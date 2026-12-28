import { describe as group, expect, it } from 'vitest';
import { decode, describe, lookalikeDistance, matches, parse } from './grammar';
import { reads } from './testing';

group('decode', () => {
  it.each([
    ['GR396621', 'GR 3966-21', 'year'],
    ['GM9413', 'GM 94-13', 'year'],
    ['GR672H', 'GR 672 H', 'letter'],
    ['DV7662J', 'DV 7662 J', 'letter'],
    ['GR2224AD', 'GR 2224-AD', 'office'],
    ['AS3520KM', 'AS 3520-KM', 'office'],
    ['M19GR903', 'M-19-GR 903', 'bike'],
  ])('reads %s', (raw, text, kind) => {
    expect(decode(reads(raw))).toMatchObject({ text, kind });
  });

  it('will not put a letter in the year', () => {
    expect(decode(reads('AS4633I2', 0.9, { 6: ['1', 0.05] })).text).toBe('AS 4633-12');
  });

  it('will not date a plate to a year before the format existed', () => {
    expect(decode(reads('GR384208', 0.8, { 7: ['9', 0.15] })).text).toBe('GR 3842-09');
  });

  it('prefers a real region over a nearly identical unknown one', () => {
    expect(decode(reads('6R396621', 0.6, { 0: ['G', 0.3] })).text).toBe('GR 3966-21');
  });

  it('leaves a foreign plate alone', () => {
    expect(decode(reads('51F22029'))).toMatchObject({ text: '51F22029', kind: 'other' });
  });
});

group('what a plate says', () => {
  it('names the region and year', () => {
    expect(describe('GR 3966-21', 'year')).toEqual({ place: 'Greater Accra', year: '2021' });
    expect(describe('AS 672 R', 'letter')).toEqual({ place: 'Ashanti', year: '2000' });
    expect(describe('GT 339 C', 'letter').year).toBe('1994–97');
    expect(describe('M-91-GR 903', 'bike')).toEqual({ place: 'Greater Accra', year: '1991' });
    expect(describe('DV 7662 J', 'letter')).toEqual({ place: 'Not yet registered (DV)' });
  });

  it('works out typed plates however they are spaced', () => {
    expect(parse('gr3966 21')).toEqual({ text: 'GR 3966-21', kind: 'year' });
    expect(parse('gr 2224 ad')).toEqual({ text: 'GR 2224-AD', kind: 'office' });
    expect(parse('GR 3966-08').kind).toBe('other');
  });
});

group('look-alikes', () => {
  it('counts them and refuses real differences', () => {
    expect(lookalikeDistance('GR 3966-21', 'GR 3966-21')).toBe(0);
    expect(lookalikeDistance('GD 3966-21', 'GO 3966-21')).toBe(1);
    expect(lookalikeDistance('GR 3966-21', 'GR 3466-21')).toBe(Infinity);
  });

  it('searches forgivingly but not blindly', () => {
    expect(matches('GR 3966-21', '3966')).toBe(true);
    expect(matches('GR 8092 Z', '80922')).toBe(true);
    expect(matches('GR 3966-21', '4411')).toBe(false);
  });
});
