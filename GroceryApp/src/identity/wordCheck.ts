/**
 * "Did you write them down?": asks for a few recovery words by position
 * before the app stops reminding someone to save them.
 */

const ASKED = 3;

/** Which words to ask for, as positions from 0, in order. */
export function pickWordPositions(wordCount: number, random: () => number = Math.random): number[] {
  const left = Array.from({ length: wordCount }, (_, i) => i);
  const picked: number[] = [];
  while (picked.length < ASKED && left.length > 0) {
    picked.push(...left.splice(Math.floor(random() * left.length), 1));
  }
  return picked.sort((a, b) => a - b);
}

/** The asked positions whose typed word is missing or wrong. Capitals and stray spaces don't count. */
export function wrongWordPositions(phrase: string, positions: number[], answers: Record<number, string>): number[] {
  const words = phrase.trim().toLowerCase().split(/\s+/);
  return positions.filter((i) => (answers[i] ?? '').trim().toLowerCase() !== words[i]);
}
