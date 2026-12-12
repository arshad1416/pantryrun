/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/__tests__'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'json'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { 
      tsconfig: 'tsconfig.test.json',
      useESM: false 
    }],
  },
  transformIgnorePatterns: [
    'node_modules/(?!(.*\\.mjs$|@nozbe/watermelondb|yjs|libsodium-wrappers|expo-secure-store))',
  ],
  moduleNameMapper: {
    '^expo-secure-store$': '<rootDir>/__mocks__/expo-secure-store.ts',
    '^expo-notifications$': '<rootDir>/__mocks__/expo-notifications.ts',
    '^expo-modules-core$': '<rootDir>/__mocks__/expo-modules-core.ts',
    '^@nozbe/watermelondb$': '<rootDir>/__mocks__/watermelondb.ts',
    '^@nozbe/watermelondb/(.*)$': '<rootDir>/__mocks__/watermelondb.ts',
    '\\.(png|jpg|jpeg|riv)$': '<rootDir>/__mocks__/file-stub.js',
    '^@rive-app/react-native$': '<rootDir>/__mocks__/rive-react-native.js',
    '^lottie-react-native$': '<rootDir>/__mocks__/lottie-react-native.js',
    '^react-native-libsodium$': '<rootDir>/__mocks__/react-native-libsodium.js',
  },
};