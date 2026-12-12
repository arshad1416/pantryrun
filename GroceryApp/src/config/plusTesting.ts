/**
 * The testing unlock (owner decision, 7 Dec 2026) ended on 11 Dec 2026.
 * Plus now needs a purchase, the EXPO_PUBLIC_PLUS_TEST_UNLOCK preview flag,
 * or the QA build.
 *
 * Its own module so the entitlement gating tests can mock it to false.
 */
export const PLUS_UNLOCKED_FOR_TESTING: boolean = false;
