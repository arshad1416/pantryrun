import { describe, expect, it } from '@jest/globals';
import { pickWordPositions, wrongWordPositions } from '../src/identity/wordCheck';

const PHRASE = 'one two three four five six seven eight nine ten eleven twelve';

describe('checking recovery words were written down', () => {
  it('asks for three different words, in order', () => {
    for (let i = 0; i < 200; i++) {
      const asked = pickWordPositions(12);
      expect(new Set(asked).size).toBe(3);
      expect(asked).toEqual([...asked].sort((a, b) => a - b));
      expect(asked.every((n) => n >= 0 && n < 12)).toBe(true);
    }
  });

  it('accepts the right words whatever the capitals or spaces', () => {
    expect(wrongWordPositions(PHRASE, [0, 5, 11], { 0: ' One', 5: 'SIX ', 11: 'twelve' })).toEqual([]);
  });

  it('names the words that are wrong, missing or swapped', () => {
    expect(wrongWordPositions(PHRASE, [0, 5, 11], { 0: 'one', 5: 'seven' })).toEqual([5, 11]);
  });
});
