/**
 * Nunito font families, loaded in App.tsx before the first screen renders.
 * Android ignores fontWeight for custom fonts, so styles pick a family by
 * weight instead of setting fontWeight.
 */

export const fonts = {
  regular: 'Nunito_400Regular',
  semibold: 'Nunito_600SemiBold',
  bold: 'Nunito_700Bold',
  extrabold: 'Nunito_800ExtraBold',
} as const;

export type FontWeightName = keyof typeof fonts;

/** Maps a CSS-style fontWeight to the closest loaded Nunito family. */
export function fontFor(weight?: string | number): string {
  const w = weight === 'bold' ? 700 : weight === 'normal' || weight === undefined ? 400 : Number(weight);
  if (w >= 800) return fonts.extrabold;
  if (w >= 700) return fonts.bold;
  if (w >= 500) return fonts.semibold;
  return fonts.regular;
}
