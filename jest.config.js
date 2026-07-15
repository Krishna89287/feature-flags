/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: 'server',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/tests/unit/**/*.test.ts', '<rootDir>/tests/integration/**/*.test.ts'],
    },
    {
      displayName: 'ui',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['<rootDir>/tests/ui/**/*.test.tsx'],
      setupFilesAfterEnv: ['<rootDir>/tests/ui/setup.ts'],
      transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: { jsx: 'react-jsx' } }],
      },
    },
  ],
  // index.ts and main.tsx are bootstraps: they wire things together and contain no
  // logic to test. seed.ts is fixture data.
  collectCoverageFrom: [
    'src/**/*.ts',
    'ui/**/*.ts',
    'ui/**/*.tsx',
    '!src/index.ts',
    '!src/db/seed.ts',
    '!ui/main.tsx',
  ],
  coverageThreshold: { global: { branches: 75, functions: 75, lines: 75, statements: 75 } },
};
