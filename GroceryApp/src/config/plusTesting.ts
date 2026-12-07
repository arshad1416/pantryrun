/**
 * Plus is unlocked on every build while testing runs (owner decision,
 * 7 Dec 2026). Unlike EXPO_PUBLIC_PLUS_TEST_UNLOCK this does not depend on
 * the build tool, so local Gradle builds get it too. Set to false when
 * testing ends, before any store release.
 *
 * Its own module so the entitlement gating tests can mock it to false.
 */
export const PLUS_UNLOCKED_FOR_TESTING: boolean = true;
