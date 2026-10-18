import { describe, it, expect } from 'vitest';
import {
  rect, right, bottom, centerX, centerY, inside, inset, sub,
  columns, rows, rowOffsets, sliderTrack, sliderHit, sliderKnobX, sliderFill,
} from '../layout/rect';
import { hitTest, hitRegion, hitsAny } from '../layout/hit';

const r = rect(10, 20, 100, 50);

describe('rect math', () => {
  it('reports edges and centres', () => {
    expect(right(r)).toBe(110);
    expect(bottom(r)).toBe(70);
    expect(centerX(r)).toBe(60);
    expect(centerY(r)).toBe(45);
  });

  it('tests containment half-open on the far edges', () => {
    expect(inside(r, 10, 20)).toBe(true);
    expect(inside(r, 109, 69)).toBe(true);
    expect(inside(r, 110, 45)).toBe(false);
    expect(inside(r, 60, 70)).toBe(false);
    expect(inside(r, 9, 45)).toBe(false);
  });

  it('insets and never goes negative', () => {
    expect(inset(r, 5)).toEqual(rect(15, 25, 90, 40));
    expect(inset(r, 100).width).toBe(0);
  });

  it('sub-rects are clipped to the parent', () => {
    expect(sub(r, 10, 10, 20, 20)).toEqual(rect(20, 30, 20, 20));
    expect(sub(r, 90, 0, 50, 10).width).toBe(10);
  });
});

describe('splitting', () => {
  it('splits columns with gaps', () => {
    const cols = columns(rect(0, 0, 100, 10), 4, 0);
    expect(cols.map((c) => c.x)).toEqual([0, 25, 50, 75]);
    expect(cols[0].width).toBe(25);
  });

  it('splits rows and offsets', () => {
    expect(rows(rect(0, 0, 10, 40), 4).map((x) => x.y)).toEqual([0, 10, 20, 30]);
    expect(rowOffsets(3, 11, 2)).toEqual([2, 13, 24]);
  });
});

describe('slider geometry', () => {
  const row = rect(0, 0, 40, 11);
  const track = sliderTrack(row, 0, 3);

  it('centres a groove in the row', () => {
    expect(track.width).toBe(40);
    expect(track.height).toBe(3);
    expect(track.y).toBe(4);
  });

  it('maps a click to 0..1 and clamps past the ends', () => {
    expect(sliderHit(track, 0)).toBe(0);
    expect(sliderHit(track, 20)).toBe(0.5);
    expect(sliderHit(track, 40)).toBe(1);
    expect(sliderHit(track, 60)).toBe(1);
    expect(sliderHit(track, -100)).toBeNull();
  });

  it('positions the knob and the fill', () => {
    expect(sliderKnobX(track, 0)).toBe(0);
    expect(sliderKnobX(track, 0.5)).toBe(20);
    expect(sliderKnobX(track, 1)).toBe(40);
    expect(sliderKnobX(track, 2)).toBe(40); // clamped
    expect(sliderFill(track, 0.25)).toEqual(rect(0, 4, 10, 3));
  });
});

describe('hit regions', () => {
  const regions = [
    { id: 'below', rect: rect(0, 0, 10, 10) },
    { id: 'above', rect: rect(0, 0, 10, 10) },
    { id: 'off', rect: rect(0, 0, 10, 10), enabled: false },
  ];

  it('picks the topmost enabled region', () => {
    expect(hitTest(regions, 5, 5)).toBe('above');
    expect(hitRegion(regions, 5, 5)?.id).toBe('above');
    expect(hitsAny(regions, 5, 5)).toBe(true);
    expect(hitTest(regions, 50, 50)).toBeNull();
  });
});
