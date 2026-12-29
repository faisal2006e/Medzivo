/** Whether two plain values say the same, however they were made: a letter typed and taken back is no change. */
export const same = (one: unknown, other: unknown): boolean =>
  one === other || JSON.stringify(one) === JSON.stringify(other);
