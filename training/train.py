"""Trains the corner finder, then the reader. Runs on a laptop CPU; resumes from its last checkpoint.

    python training/train.py corners --minutes 8
    python training/train.py reader --minutes 60
"""

from __future__ import annotations

import argparse
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from gatebook.nets import LOOSE, CornerFinder, Reader, straighten

DATA, RUNS = Path("data/gatebook"), Path("runs/gatebook")


def load_synth() -> dict[str, torch.Tensor]:
    parts = [np.load(f) for f in sorted(DATA.glob("synth-*.npz"))]
    return {k: torch.from_numpy(np.concatenate([p[k] for p in parts])) for k in ("images", "corners", "labels")}


def shake_light(x: torch.Tensor) -> torch.Tensor:
    """Brightness, contrast, gamma, inversion and noise: cheap variety on top of the rendered damage."""
    n = x.shape[0]
    r = lambda lo, hi: torch.empty(n, 1, 1, 1).uniform_(lo, hi)  # noqa: E731
    x = 255 * (x / 255).clamp(1e-3, 1) ** r(0.6, 1.6)
    x = x * r(0.6, 1.2) + r(-20, 30)
    x = torch.where(torch.rand(n, 1, 1, 1) < 0.08, 255 - x, x)
    return (x + torch.randn_like(x) * r(0, 7)).clamp(0, 255)


def save(path: Path, **state) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    torch.save(state, tmp)
    tmp.replace(path)


def corner_targets(images, corners):
    x = F.interpolate(images[:, None].float(), LOOSE, mode="area")
    return x, corners


@torch.no_grad()
def corner_error(net, x, y) -> float:
    net.eval()
    e = torch.cat([(net(x[i : i + 256]) - y[i : i + 256]).norm(dim=2) for i in range(0, len(x), 256)])
    net.train()
    return e.mean().item()


def exact(pred: torch.Tensor, labels: torch.Tensor) -> float:
    return (pred == labels).all(1).float().mean().item()


class Clock:
    """Learning rate and stopping follow minutes of training done, so a resumed run ends where it should."""

    def __init__(self, minutes: float, spent: float, peak: float):
        self.total, self.spent, self.peak, self.t = minutes * 60, spent, peak, time.time()

    @property
    def now(self) -> float:
        return self.spent + time.time() - self.t

    def rate(self) -> float:
        f = min(1.0, self.now / self.total)
        return self.peak * min(1.0, f / 0.04 + 0.05) * (0.02 + 0.98 * 0.5 * (1 + math.cos(math.pi * f)))


def run(name: str, net, clock_minutes: float, peak: float, step, validate) -> None:
    path = RUNS / f"{name}.pt"
    opt = torch.optim.AdamW(net.parameters(), lr=peak, weight_decay=0.02, betas=(0.9, 0.98))
    spent = 0.0
    average = {k: v.clone() for k, v in net.state_dict().items()}
    if path.exists():
        s = torch.load(path)
        net.load_state_dict(s["net"])
        opt.load_state_dict(s["opt"])
        average, spent = s["average"], s["spent"]
        print(f"resumed at {spent / 60:.1f} min", flush=True)
    clock = Clock(clock_minutes, spent, peak)
    net.train()
    i, logged, seen, loss_sum, last = 0, 0, 0, 0.0, time.time()
    while clock.now < clock.total:
        for g in opt.param_groups:
            g["lr"] = clock.rate()
        loss, n = step()
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 2.0)
        opt.step()
        i, seen, loss_sum = i + 1, seen + n, loss_sum + loss.item()
        keep = min(0.998, i / (i + 20)) if spent == 0 else 0.998
        for k, v in net.state_dict().items():
            average[k] = v.clone() if not v.is_floating_point() else average[k].lerp_(v, 1 - keep)
        if time.time() - last > 90 or clock.now >= clock.total:
            live = {k: v.clone() for k, v in net.state_dict().items()}
            net.load_state_dict(average)
            report = validate(net)
            save(path, net=live, opt=opt.state_dict(), average=average, spent=clock.now)
            net.load_state_dict(live)
            net.train()
            print(f"{clock.now / 60:5.1f} min  step {i:5d}  {seen / (time.time() - clock.t):4.0f}/s  loss {loss_sum / max(1, i - logged):.4g}  {report}", flush=True)
            loss_sum, last, logged = 0.0, time.time(), i


def train_corners(a) -> None:
    d = load_synth()
    x, y = corner_targets(d["images"], d["corners"])
    held = 1500
    net = CornerFinder()

    def step():
        i = torch.randint(held, len(x), (a.batch,))
        bx, by = shake_light(x[i]), y[i]
        # A little shift and zoom: the detector's box is never quite where training put it.
        z = 1 + torch.empty(len(i), 1, 2).uniform_(-0.10, 0.10)
        t = torch.empty(len(i), 1, 2).uniform_(-0.05, 0.05)
        theta = torch.zeros(len(i), 2, 3)
        theta[:, 0, 0], theta[:, 1, 1], theta[:, :, 2] = z[:, 0, 0], z[:, 0, 1], t[:, 0] * 2
        bx = F.grid_sample(bx, F.affine_grid(theta, bx.shape, align_corners=False), padding_mode="border", align_corners=False)
        by = (by - 0.5 - t) / z + 0.5
        return F.smooth_l1_loss(net(bx), by, beta=0.01) * 10, len(i)

    run("corners", net, a.minutes, 2e-3, step, lambda n: f"corner error {corner_error(n, x[:held], y[:held]) * 100:.2f}% of box")


def train_reader(a) -> None:
    d = load_synth()
    images, corners, labels = d["images"], d["corners"], d["labels"].long()
    r = np.load(DATA / "real.npz")
    real, real_labels = torch.from_numpy(r["images"]), torch.from_numpy(r["labels"]).long()
    finder = CornerFinder().eval()
    finder.load_state_dict(torch.load(RUNS / "corners.pt")["average"])
    with torch.no_grad():
        real_corners = torch.cat([finder(F.interpolate(b[:, None].float(), LOOSE, mode="area")) for b in real.split(256)])
        synth_found = finder(F.interpolate(images[:1000, None].float(), LOOSE, mode="area"))
    held, held_real = 1000, len(real) // 12
    share = min(a.real, 0.5)
    net = Reader()
    print(f"{len(images)} synthetic, {len(real)} real plates; {sum(p.numel() for p in net.parameters()) / 1e6:.2f} M parameters", flush=True)

    def step():
        n_real = int(a.batch * share)
        i, j = torch.randint(held, len(images), (a.batch - n_real,)), torch.randint(held_real, len(real), (n_real,))
        x = torch.cat([images[i], real[j]])[:, None].float()
        q = torch.cat([corners[i], real_corners[j]])
        size = q.amax(1, keepdim=True) - q.amin(1, keepdim=True)
        q = q + size * (torch.randn_like(q) * 0.018 + torch.randn(len(q), 1, 2) * 0.012)
        flat = shake_light(straighten(x, q))
        target = torch.cat([labels[i], real_labels[j]])
        loss = F.cross_entropy(net.logits(flat).transpose(1, 2), target, label_smoothing=0.03, reduction="mean")
        return loss, len(x)

    @torch.no_grad()
    def validate(n):
        n.eval()
        read = lambda im, q: torch.cat([n.logits(straighten(b[:, None].float(), c)).argmax(2) for b, c in zip(im.split(256), q.split(256))])  # noqa: E731
        s = exact(read(images[:held], synth_found), labels[:held])
        w = exact(read(real[:held_real], real_corners[:held_real]), real_labels[:held_real])
        return f"exact: synthetic {s:.3f}, real (agreed labels) {w:.3f}"

    run("reader", net, a.minutes, 3e-3, step, validate)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("what", choices=("corners", "reader"))
    p.add_argument("--minutes", type=float, default=10)
    p.add_argument("--batch", type=int, default=96)
    p.add_argument("--real", type=float, default=0.25, help="share of each batch that is real plates")
    p.add_argument("--threads", type=int, default=6)
    a = p.parse_args()
    torch.manual_seed(int(time.time()) % 10_000)  # a resumed run must not repeat its batches
    torch.set_num_threads(a.threads)
    {"corners": train_corners, "reader": train_reader}[a.what](a)
