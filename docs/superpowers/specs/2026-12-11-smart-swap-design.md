# Smart Swap — design

Status: approved design, 2026-12-11. Branch: `feat/smart-swap`.

## What it is

Smart Swap lets a family decide, **per list item**, how PantryRun may swap that item:

| Mode | What happens |
|------|--------------|
| `cheaper` | The app suggests a cheaper **brand of the same product**; one tap applies it. |
| `fallback` | When the shopper finds the item **out of stock**, the app offers a substitute. |
| `both` | Both of the above. |
| unset | Smart Swap is off for the item (default). |

Smart Swap is a **PantryRun Plus** feature.

## Out of scope

- Different pack sizes or "close substitutes" (e.g. thighs for breasts) in cheaper mode.
- A family-wide or per-person default mode.
- Automatic swaps without a tap.
- Nutrition-based ("healthier") swaps.
- Any new data sent to the relay or third parties.

## 1. Data

Two optional fields on `GroceryItem` (`src/types/index.ts`):

```ts
/** How Smart Swap may swap this item. Absent = off. */
swapMode?: 'cheaper' | 'fallback' | 'both';
/** Family-named backup used when the item is out of stock. */
swapBackup?: string;
```

**Sync.** Item edits set only the changed keys on the item's `Y.Map`
(`yjsUpdateItem` / `yjsBatchUpdate` in `src/sync/yjs-adapter.ts`), so older app
versions leave these fields alone. Known limitation: paths that rebuild an item
from a full copy on an older client (moving between lists, recovery copy) may drop
them; the setting then turns off. Accepted.

**Local storage.** WatermelonDB schema goes from version 6 to 7 with an
`addColumns` migration on the items table:

- `swap_mode` — string, optional, plaintext (an enum, not personal text).
- `swap_backup` — string, optional, **encrypted** with a new field context
  `GROCERY_ITEM_SWAP_BACKUP`, handled in `src/storage/hydrate.ts` the same way as
  `notes`.

`GroceryItemModel` (`src/storage/models.ts`) gains both props. Unknown
`swap_mode` values read back as unset.

The chosen brand stays in the existing `Brand:` note line (`src/pricing/item-brand.ts`).

## 2. Logic — `src/pricing/smart-swap.ts` (new, pure functions)

### `findCheaperBrand(item, ctx) → CheaperBrand | null`

`ctx` = `{ perStorePrices, brandPreferences?, plan?, storeId?, plannedOffer? }`.
Returns `{ brand, storeId, storeName, offer, cost, saving }` or `null`.

1. Applies only when `item.swapMode` is `cheaper` or `both`.
2. **Current brand** = the item's `Brand:` line, else the household's top learned
   brand (`getPreferredBrands`). No current brand → `null` (the basket already takes
   any brand).
   With only a learned brand (no `Brand:` line), suggest only when the plan's offer for the
   item (`plannedOffer`) actually carries that brand; otherwise the basket already buys the
   cheaper brand and a chip would claim a saving the family already gets.
Comparison is **within one store**: the store where the trip plan buys the item (`storeId`,
   from the list screen's planned line). A cheaper brand at a store the family isn't using is
   not a swap, and comparing only there keeps the chip from flipping between two brands. Items
   with no planned line get no chip. (Without `storeId`, the pure function compares every store
   and returns the largest saving.)
3. **Current cost** = at that store, the cheapest eligible offer carrying the current brand, priced with
   `lineCost` for the item's quantity. No such offer, or that offer has no known
   `packageSize` (sizes can't be confirmed equal) → `null`.
4. **Candidates** are offers for the item at the same store that:
   - carry a brand outside the current brand's family (case-insensitive; aliases such as PC ↔
     President's Choice and sub-lines such as "Lactantia PurFiltre" count as the same brand), taken from the offer's
     `brand` field or, when missing, from a known brand (catalog or learned) in its product name;
   - have the same `packageSize` and `unit` as the current offer;
   - keep the item's hard attributes (`HARD_ATTRIBUTES` from `intent.ts`: 2%,
     lactose-free, organic, …);
   - pass `filterEligiblePrices` (not expired, variant-checked) and are not `isDemo`.
5. Picks the candidate with the lowest `lineCost`. Returns it only if it saves at
   least **$0.25** versus the current cost; otherwise `null`.

### `suggestFallbacks(item, catalog) → FallbackSuggestion[]`

1. Applies only when `item.swapMode` is `fallback` or `both`.
2. If `swapBackup` is set → exactly one suggestion `{ name: swapBackup, source: 'family' }`.
3. Otherwise → up to **3** catalog items in the item's category whose head noun (last
   `extractKeywords` keyword) matches the item's and that keep every hard attribute in the
   item's name and "organic" if it has it (so "Organic bananas" never falls back to plain "Bananas", though plain "Bananas" may be offered "Organic Bananas"; so "Lactose free milk" never falls back to "Milk", and "Canned Tomatoes" never
   to "Canned Tuna"), excluding the item itself, as `{ name, source: 'app' }`. Many catalog
   items have no such neighbour; they show the "no backup" message.
4. Nothing matches → empty array.

## 3. UI

### Item edit screen (`ItemEditScreen.tsx`)

A **Smart Swap** section:

- Segmented control: Off / Cheaper / Fallback / Both → writes `swapMode`.
- "Backup if out of stock" text field, shown for Fallback and Both → writes
  `swapBackup` (trimmed; blank clears it).
- Without Plus, tapping the control opens `PlusPaywall`; the value does not change.

### Cheaper chip (`ItemRow.tsx`)

When `findCheaperBrand` returns a result, the row shows a chip:
**"Swap: {brand} · save ${saving}"**. Tapping it writes the brand into the `Brand:`
line (`setItemBrand`) through the normal item update, so it syncs to the family.
Nothing changes without a tap. The chip disappears when no cheaper brand is known.

### Out of stock (item long-press menu)

For items with `swapMode` `fallback` or `both`, the long-press menu gets
**"Out of stock"**. It opens a second in-app dialog (the themed `Alert` from
`components/dialog/dialogStore`, which shows every button on Android):

- With suggestions: title "{item} is out of stock", message "Get one of these instead?",
  listing the suggestions (family backup first, labelled "(family backup)"), plus **Keep**.
  - Choosing one renames the item to that name, keeps quantity, unit and `swapMode`, removes
    the old `Brand:` line (it belonged to the old product), and adds a
    `Swapped from: {original name}` line to the notes. `swapBackup` is cleared. The price
    matcher ignores `Swapped from:` lines, so the substitute is priced on its own name.
  - **Keep** changes nothing.
- With none: title "{item} is out of stock", message "No backup was set for this item.",
  with **OK**.

### Paywall

Add a Smart Swap line to `PLUS_FEATURES` (`src/config/entitlements.ts`).

## 4. Plus gating

- Not entitled (`isPlusEntitled()` false): the chip, the "Out of stock" action and the
  sheet do not appear; the edit-screen control opens the paywall.
- Stored `swapMode` / `swapBackup` are kept when Plus lapses and work again on renewal.
- Cheaper chips also need prices, which need the existing opt-in local prices.
  Without prices nothing is shown; no extra message.

## 5. Privacy

All matching runs on the device from data the app already has. `swapBackup` is
encrypted at rest and synced inside the E2E-encrypted list document. Nothing new
goes to the relay.

## 6. Testing (Jest)

- `smart-swap.test.ts`, `findCheaperBrand`:
  - returns the cheaper same-size brand;
  - rejects a different package size;
  - rejects a lost hard attribute (2% vs skim);
  - rejects expired and demo offers;
  - enforces the $0.25 threshold;
  - returns `null` without a current brand;
  - returns `null` when the mode is `fallback` or unset.
- `smart-swap.test.ts`, `suggestFallbacks`:
  - the family backup wins;
  - catalog matches stay in the same category and share a keyword;
  - at most 3 results;
  - empty array when nothing matches;
  - empty array when the mode is `cheaper`.
- Storage: the v6 → v7 migration adds the columns; `swap_backup` round-trips encrypted;
  an unknown `swap_mode` reads as unset.
- Components:
  - tapping the chip writes the `Brand:` line;
  - choosing a fallback renames the item and adds `Swapped from:`;
  - without Plus, the chip and "Out of stock" are hidden and the edit control opens
    the paywall.
