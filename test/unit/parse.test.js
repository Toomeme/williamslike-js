import { describe, it, expect } from 'vitest';
import { parseDecl, parsePath, parseProps, defineFeel, getFeel, feelNames, resolve } from '../../src/index.js';

describe('parseDecl()', () => {
  it('parses numbers, px and words', () => {
    expect(parseDecl('weight: 0.5; distance: 40px; settle: spring')).toEqual({
      weight: 0.5, distance: 40, settle: 'spring',
    });
  });

  it('reads ms and s durations as milliseconds', () => {
    expect(parseDecl('duration: 620').duration).toBe(620);
    expect(parseDecl('duration: 620ms').duration).toBe(620);
    expect(parseDecl('duration: 0.4s').duration).toBe(400);
  });

  it('maps author names onto engine keys', () => {
    expect(parseDecl('anticipation: 0.2; start-scale: 0.5')).toEqual({ anticipate: 0.2, scale: 0.5 });
  });

  it('reads boolean flags', () => {
    expect(parseDecl('preserve-volume: off').preserveVolume).toBe(false);
    expect(parseDecl('preserve-volume: on').preserveVolume).toBe(true);
  });

  it('ignores unknown keys, empty values and stray text', () => {
    expect(parseDecl('wobble: 3; weight: ; nonsense; overshoot: 0.1')).toEqual({ overshoot: 0.1 });
    expect(parseDecl('')).toEqual({});
    expect(parseDecl(null)).toEqual({});
  });
});

describe('parsePath()', () => {
  it('parses "x,y; x,y" waypoints', () => {
    expect(parsePath('0,0; 40,-60; 120,0')).toEqual([[0, 0], [40, -60], [120, 0]]);
  });

  it('needs at least two valid points', () => {
    expect(parsePath('0,0')).toBeNull();
    expect(parsePath('0,0; a,b')).toBeNull();
    expect(parsePath('')).toBeNull();
  });

  it('passes arrays through', () => {
    const p = [[0, 0], [1, 1]];
    expect(parsePath(p)).toBe(p);
  });
});

describe('parseProps()', () => {
  it('keeps commas inside values intact', () => {
    expect(parseProps('border-radius: 50% > 0%; background-color: rgb(43,38,216) > rgb(232,72,47)')).toEqual({
      'border-radius': ['50%', '0%'],
      'background-color': ['rgb(43,38,216)', 'rgb(232,72,47)'],
    });
  });

  it('returns null when nothing usable is declared', () => {
    expect(parseProps('opacity: 1')).toBeNull();
    expect(parseProps('')).toBeNull();
  });
});

describe('feels', () => {
  it('ships the four built-in feels', () => {
    expect(feelNames()).toEqual(expect.arrayContaining(['snap', 'toon', 'jelly', 'sober']));
  });

  it('normalizes author aliases when defining a feel', () => {
    defineFeel('test-feel', { anticipation: 0.2, 'start-scale': 0.6 });
    expect(getFeel('test-feel')).toEqual({ anticipate: 0.2, scale: 0.6 });
  });
});

describe('resolve() cascade', () => {
  const el = (attrs) => ({ getAttribute: (n) => attrs[n] ?? null });

  it('layers defaults, feel, data-wl-tune and JS overrides in that order', () => {
    const node = el({ 'data-wl': 'drop', 'data-wl-feel': 'toon', 'data-wl-tune': 'overshoot: 0.5; distance: 60px' });
    const o = resolve(node, { distance: 10 });
    expect(o.motion).toBe('drop');
    expect(o.weight).toBe(getFeel('toon').weight);   // from the feel
    expect(o.overshoot).toBe(0.5);                    // tune beats feel
    expect(o.distance).toBe(10);                      // JS beats tune
  });

  it("defaults to the 'rise' motion", () => {
    expect(resolve(el({})).motion).toBe('rise');
  });

  it('reads data-wl-path and data-wl-props', () => {
    const o = resolve(el({ 'data-wl-path': '0,0; 10,10', 'data-wl-props': 'opacity: 0 > 1' }));
    expect(o.path).toEqual([[0, 0], [10, 10]]);
    expect(o.props).toEqual({ opacity: ['0', '1'] });
  });
});
