import { requireOptionalNativeModule } from 'expo-modules-core';

import type { KeyBackupNativeModule } from './KeyBackup.types';

/**
 * Null when the running binary has no KeyBackup module — e.g. an OTA update
 * landing on a build made before this module existed. Callers must treat
 * null as "feature unavailable", never as an error.
 */
export default requireOptionalNativeModule<KeyBackupNativeModule>('KeyBackup');
