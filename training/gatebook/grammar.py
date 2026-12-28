"""What a Ghanaian number plate can say, and the most probable plate given a reader's output.

Four layouts are in use, or about to be:

    year    GR 3966-21   since 2009: region, 1-4 digits, two-digit year of registration
    letter  GR 672 H     1994-2008: region, 1-4 digits, one letter for the year; also DV 7662J
    bike    M-19-GR 903  motorcycles: M, year, region, number
    office  GR 2224-AD   from 1 February 2027: region, digits, two-letter DVLA office code

`web/src/engine/grammar.ts` is the same decoder in TypeScript, reading the same plates.json.
`training/export.py` writes shared test vectors, so the two can't drift apart without a test failing.
"""

from __future__ import annotations

import json
import random
from dataclasses import dataclass
from pathlib import Path

import numpy as np

# One file holds the rules for both this code and the web app.
RULES = json.loads((Path(__file__).parents[2] / "web/src/engine/plates.json").read_text(encoding="utf-8"))
ALPHABET: str = RULES["alphabet"]  # "_" fills unused slots
SLOTS: int = RULES["slots"]
BLANK = ALPHABET.index("_")
FIRST_YEAR, LAST_YEAR = RULES["years"]
REGIONS = {code for codes in RULES["regions"].values() for code in codes}
CODES = sorted(REGIONS | set(RULES["services"]))

# Log-priors in nats, chosen on the development plates only (evaluate.py --tune).
UNKNOWN_REGION: float = RULES["unknownRegion"]
KIND_PRIOR: dict[str, float] = RULES["kindPrior"]
# The free reading replaces the Ghanaian one when it is this much more probable (a foreign plate).
FOREIGN_MARGIN: float = RULES["foreignMargin"]


@dataclass
class Reading:
    text: str  # as printed: "GR 3966-21"
    kind: str  # year | letter | office | bike | other
    confidence: float  # mean probability of the chosen characters
    chars: list[float]  # one probability per character, spaces and hyphens left out

    @property
    def sure(self) -> bool:
        """The app's rule for writing a plate down without asking for a check (isSure in tracker.ts)."""
        return self.kind != "other" and self.confidence >= 0.9 and min(self.chars) >= 0.6


def bare(text: str) -> str:
    return "".join(c for c in text.upper() if c.isalnum())


def pretty(text: str, kind: str) -> str:
    if kind == "year" or kind == "office":
        return f"{text[:2]} {text[2:-2]}-{text[-2:]}"
    if kind == "letter":
        return f"{text[:2]} {text[2:-1]} {text[-1]}"
    if kind == "bike":
        return f"M-{text[1:3]}-{text[3:5]} {text[5:]}"
    return text


def decode(probs: np.ndarray) -> Reading:
    """probs: [SLOTS, 37], each row a distribution over ALPHABET."""
    logp = np.log(np.maximum(probs, 1e-7))
    rest = lambda n: logp[n:, BLANK].sum()  # noqa: E731

    def region(at: int) -> tuple[float, str]:
        """Known codes first, any other letter pair with a penalty."""
        a, b = (int(logp[at + i, 10:36].argmax()) + 10 for i in (0, 1))
        best = (logp[at, a] + logp[at + 1, b] + UNKNOWN_REGION, ALPHABET[a] + ALPHABET[b])
        for code in CODES:
            best = max(best, (logp[at, ALPHABET.index(code[0])] + logp[at + 1, ALPHABET.index(code[1])], code))
        return best

    def number(at: int, digits: int) -> tuple[float, str]:
        first = 1 + int(logp[at, 1:10].argmax())  # numbers never start with 0
        later = [int(logp[i, :10].argmax()) for i in range(at + 1, at + digits)]
        return logp[at, first] + sum(logp[at + 1 + i, d] for i, d in enumerate(later)), str(first) + "".join(map(str, later))

    best = (-np.inf, "", "other")
    front, bike_region = region(0), region(3)
    y1, y2 = int(logp[1, :10].argmax()), int(logp[2, :10].argmax())
    for digits in range(1, 5):
        end = 2 + digits
        n = number(2, digits)
        score = front[0] + n[0]
        year = max((logp[end, y // 10] + logp[end + 1, y % 10], f"{y:02d}") for y in range(FIRST_YEAR, LAST_YEAR + 1))
        l1, l2 = (int(logp[i, 10:36].argmax()) + 10 for i in (end, end + 1))
        m = number(5, digits)
        for kind, total, text in (
            ("year", score + year[0] + rest(end + 2), front[1] + n[1] + year[1]),
            ("letter", score + logp[end, l1] + rest(end + 1), front[1] + n[1] + ALPHABET[l1]),
            ("office", score + logp[end, l1] + logp[end + 1, l2] + rest(end + 2), front[1] + n[1] + ALPHABET[l1] + ALPHABET[l2]),
            ("bike", logp[0, ALPHABET.index("M")] + logp[1, y1] + logp[2, y2] + bike_region[0] + m[0] + rest(5 + digits), f"M{y1}{y2}{bike_region[1]}{m[1]}"),
        ):
            if total + KIND_PRIOR[kind] > best[0]:
                best = (total + KIND_PRIOR[kind], text, kind)

    free_slots = probs.argmax(1)
    if logp.max(1).sum() - best[0] > FOREIGN_MARGIN:
        used = [i for i, c in enumerate(free_slots) if c != BLANK]
        text = "".join(ALPHABET[free_slots[i]] for i in used)
        chars = [float(probs[i, free_slots[i]]) for i in used]
        return Reading(text, "other", float(np.mean(chars)) if chars else 0.0, chars)

    _, text, kind = best
    chars = [float(probs[i, ALPHABET.index(c)]) for i, c in enumerate(text)]
    return Reading(pretty(text, kind), kind, float(np.mean(chars)), chars)


def encode(text: str) -> list[int]:
    text = bare(text)[:SLOTS]
    return [ALPHABET.index(c) for c in text] + [BLANK] * (SLOTS - len(text))


def sample(rng: random.Random, force: str | None = None) -> tuple[str, str]:
    """A random plate as (text, kind). Digits are uniform so the reader learns shapes, not habits."""
    code = rng.choice(sorted(REGIONS)) if rng.random() < 0.8 else rng.choice("ABCDEFGHNOPSUVW") + rng.choice("ABCDEGHLMNPRSTVWXYZ")
    digits = rng.choices((1, 2, 3, 4), (2, 6, 22, 70))[0]
    number = str(rng.randint(10 ** (digits - 1), 10**digits - 1))
    roll = 0.93 if force == "bike" else rng.random()
    if roll < 0.60:
        return f"{code} {number}-{rng.randint(FIRST_YEAR, LAST_YEAR):02d}", "year"
    if roll < 0.74:
        return f"{code} {number} {rng.choice('ABCDEFGHJKLMNPQRSTUVWXYZ')}", "letter"
    if roll < 0.80:
        return f"DV {number}{rng.choice('ABCDEFGHJKLMNPRSTUVWXYZ')}", "letter"
    if roll < 0.92:
        office = rng.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ") + rng.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
        return f"{code} {number}-{office}", "office"
    if roll < 0.94:
        return f"M-{rng.choice((rng.randint(9, 27), rng.randint(90, 99))):02d}-{code} {number}", "bike"
    n = rng.randint(5, 9)  # anything else: keeps the reader honest about what is printed
    return "".join(rng.choice(ALPHABET[:36]) for _ in range(n)), "other"
