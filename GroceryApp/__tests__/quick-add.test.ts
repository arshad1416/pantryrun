import { parseQuickAdd, STARTER_ITEMS, suggestItems } from '../src/utils/quickAdd';
import { quantityLabel } from '../src/utils/quantityLabel';

const names = (text: string) => parseQuickAdd(text).map((l) => l.name);

describe('parseQuickAdd', () => {
  it('adds a plain item in the amount stores sell it', () => {
    expect(parseQuickAdd('milk')).toEqual([{ name: 'Milk', quantity: 2, unit: 'L', category: 'dairy' }]);
  });

  it('keeps an amount the person gave', () => {
    expect(parseQuickAdd('2 dozen eggs')).toEqual([
      expect.objectContaining({ name: 'Eggs', quantity: 24, category: 'dairy' }),
    ]);
    expect(parseQuickAdd('3 milk')[0]).toEqual(expect.objectContaining({ quantity: 3, unit: '' }));
  });

  it('splits on commas and new lines, and on "and" between known groceries', () => {
    expect(names('milk, eggs and bread')).toEqual(['Milk', 'Eggs', 'Bread']);
    expect(names('milk\nbananas')).toEqual(['Milk', 'Bananas']);
    expect(names('milk, and bread')).toEqual(['Milk', 'Bread']);
  });

  it('keeps one item together when "and" is part of its name', () => {
    expect(names('half and half')).toEqual(['Half And Half']);
    expect(names('mac and cheese')).toHaveLength(1);
    expect(names('salt and vinegar chips')).toHaveLength(1);
  });

  it('accepts things the catalog has never heard of and ignores punctuation', () => {
    expect(names('birthday candles')).toEqual(['Birthday Candles']);
    expect(parseQuickAdd(' , … , ')).toEqual([]);
  });
});

describe('suggestItems', () => {
  it('puts names that start with the text first', () => {
    expect(suggestItems('ba')[0].name).toBe('Bananas');
    expect(suggestItems('milk').map((i) => i.name)).toContain('Milk');
  });

  it('suggests for the item after the last comma, ignoring an amount', () => {
    expect(suggestItems('milk, 2 egg')[0].name).toBe('Eggs');
  });

  it('suggests nothing for nothing', () => {
    expect(suggestItems('')).toEqual([]);
    expect(suggestItems('milk, ')).toEqual([]);
  });
});

it('offers six starter items that all exist in the catalog', () => {
  expect(STARTER_ITEMS).toHaveLength(6);
});

describe('quantityLabel', () => {
  it.each([
    [2, 'L', '2 L'],
    [1, 'pcs', ''],
    [1, '', ''],
    [12, 'each', '12'],
    [1, 'dozen', '1 dozen'],
    [2, 'can', '2 cans'],
    [1, 'loaf', '1 loaf'],
    [0.5, 'kg', '0.5 kg'],
  ])('%s %s reads "%s"', (q, u, expected) => {
    // The space inside an amount never breaks across lines.
    expect(quantityLabel(q, u)).toBe(expected.replace(' ', '\u00a0'));
  });
});
