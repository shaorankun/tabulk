/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'jsdom',
  transform: { '^.+\\.tsx?$': ['ts-jest', { tsconfig: { jsx: 'react-jsx' } }] },
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  setupFiles: ['<rootDir>/src/test/jestChromeSetup.ts', '<rootDir>/src/test/mockStorage.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/test/jestDomSetup.ts'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
};