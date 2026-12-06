/**
 * Mock for expo-modules-core — only requireOptionalNativeModule, which is all
 * the app's JS uses directly. Exposes an in-memory "KeyBackup" native module
 * (modules/key-backup) whose behaviour tests can steer through
 * `keyBackupMock`.
 */

export const keyBackupMock = {
  /** false = the binary has no KeyBackup module (e.g. OTA on an older build). */
  installed: true,
  provider: 'apple' as 'apple' | 'google',
  available: true,
  cloudBacked: true,
  failSave: false,
  failLoad: false,
  failClear: false,
  value: null as string | null,
  saves: [] as string[],
  clears: 0,
  reset(): void {
    this.installed = true;
    this.provider = 'apple';
    this.available = true;
    this.cloudBacked = true;
    this.failSave = false;
    this.failLoad = false;
    this.failClear = false;
    this.value = null;
    this.saves = [];
    this.clears = 0;
  },
};

function codedError(code: string): Error {
  const err = new Error('mock native failure') as Error & { code: string };
  err.code = code;
  return err;
}

const KeyBackup = {
  get provider() {
    return keyBackupMock.provider;
  },
  async isAvailable(): Promise<boolean> {
    return keyBackupMock.available;
  },
  async save(value: string): Promise<boolean> {
    if (keyBackupMock.failSave) throw codedError('ERR_KEY_BACKUP_STORE');
    keyBackupMock.value = value;
    keyBackupMock.saves.push(value);
    return keyBackupMock.cloudBacked;
  },
  async load(): Promise<string | null> {
    if (keyBackupMock.failLoad) throw codedError('ERR_KEY_BACKUP_READ');
    return keyBackupMock.value;
  },
  async clear(): Promise<void> {
    if (keyBackupMock.failClear) throw codedError('ERR_KEY_BACKUP_DELETE');
    keyBackupMock.value = null;
    keyBackupMock.clears += 1;
  },
  async isCloudBacked(): Promise<boolean> {
    return keyBackupMock.cloudBacked;
  },
};

export function requireOptionalNativeModule<T = any>(name: string): T | null {
  if (name === 'KeyBackup' && keyBackupMock.installed) return KeyBackup as unknown as T;
  return null;
}

export function requireNativeModule<T = any>(name: string): T {
  const mod = requireOptionalNativeModule<T>(name);
  if (!mod) throw new Error(`Cannot find native module '${name}'`);
  return mod;
}
