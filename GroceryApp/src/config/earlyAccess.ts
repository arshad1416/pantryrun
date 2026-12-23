/**
 * Plus is free for everyone at launch (owner decision, 22 Dec 2026).
 *
 * While true, every Plus feature is on without a purchase, nothing in the app
 * sells Plus, and the store is never contacted. Setting it to false brings
 * back the paywall and the purchase checks unchanged.
 *
 * Before charging, tell people inside the app first: PLUS_EARLY_ACCESS_PROMISE
 * is shown to every early user.
 *
 * Its own module so the purchase tests can mock it to false.
 */
export const PLUS_FREE_EARLY_ACCESS: boolean = true;

export const PLUS_EARLY_ACCESS_PROMISE =
  'Plus is free right now. If we ever charge for it, we will tell you here first. ' +
  'You will never be charged unless you choose to subscribe.';

/** What Plus adds, in the words shown to early users. */
export const PLUS_EARLY_ACCESS_FEATURES: ReadonlyArray<{ title: string; body: string }> = [
  { title: 'Trip planner', body: 'Works out which one, two or three stops cost the least for your list.' },
  { title: 'Every store near you', body: "Compares this week's prices across all the stores we have, not just one." },
  { title: 'Smart Swap', body: 'Points out a cheaper brand, and keeps a backup for when something is sold out.' },
  { title: 'Favourite brands', body: 'Remembers what your family usually buys. This stays inside your family.' },
  { title: 'Flyer scanning', body: 'Reads prices from a photo of a paper flyer.' },
];
