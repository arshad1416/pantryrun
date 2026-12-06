/**
 * Shape of the native KeyBackup module (modules/key-backup).
 *
 * Every function is async. Values are small UTF-8 strings (< 4 KB); the
 * caller (src/identity/keyBackup.ts) owns the payload format.
 */
export interface KeyBackupNativeModule {
  /** 'apple' on iOS (iCloud Keychain), 'google' on Android (Block Store). */
  readonly provider: 'apple' | 'google';
  /** iOS: always true. Android: Google Play services present and usable. Never throws. */
  isAvailable(): Promise<boolean>;
  /**
   * Store the value, replacing any earlier one. Resolves to whether the copy
   * is set to leave the device (iOS: synchronizable item written; Android:
   * Block Store end-to-end-encrypted cloud backup was available and requested).
   */
  save(value: string): Promise<boolean>;
  /** The stored value, or null when nothing is stored. */
  load(): Promise<string | null>;
  /** Delete the stored value. Resolves when nothing is stored any more. */
  clear(): Promise<void>;
  /** iOS: true. Android: BlockstoreClient.isEndToEndEncryptionAvailable(). */
  isCloudBacked(): Promise<boolean>;
}
