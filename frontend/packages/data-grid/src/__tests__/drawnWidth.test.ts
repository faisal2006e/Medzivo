import { describe, expect, it } from 'vitest';
import { spareALittle } from '../components/drawnWidth';

const total = (widths: number[]) => widths.reduce((sum, width) => sum + width, 0);
const words = { dataType: 'string' as const };
const day = { dataType: 'date' as const };

describe('a table a little too wide for its frame', () => {
  it('takes the pixels from the columns of words and fits exactly', () => {
    const widths = spareALittle([words, day, words, words], [220, 120, 160, 110], 594);
    expect(total(widths)).toBe(594);
    expect(widths[1]).toBe(120);
    // A code is as wide as it is.
    expect(widths[3]).toBe(110);
    expect(220 - widths[0]).toBeGreaterThanOrEqual(160 - widths[2]);
  });

  it('leaves one that fits, one that is much too wide, and one with nothing to spare', () => {
    for (const [columns, widths, frame] of [
      [[words, day], [200, 120], 400],
      [[words, words], [600, 600], 900],
      [[day, day], [200, 200], 390],
    ] as const)
      expect(spareALittle([...columns], [...widths], frame)).toEqual([...widths]);
  });
});
