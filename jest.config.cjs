/**
 * Front-end tests: Jest runs them, React Testing Library drives the components,
 * and jsdom stands in for the browser. Run with `npm test`.
 */
module.exports = {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/tests'],
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  /* SWC turns TypeScript and JSX into JavaScript Jest can run. */
  transform: {
    '^.+\\.(t|j)sx?$': [
      '@swc/jest',
      {
        jsc: { parser: { syntax: 'typescript', tsx: true }, transform: { react: { runtime: 'automatic' } } },
        module: { type: 'commonjs' },
      },
    ],
  },
  moduleNameMapper: {
    /* Styles mean nothing in a test. */
    '\\.css$': '<rootDir>/tests/styleStub.cjs',
    /* `config.ts` reads Vite's `import.meta.env`, which only exists in a real build. */
    '^@/lib/config$': '<rootDir>/tests/configStub.ts',
    /* The same `@/` shortcut the app uses. */
    '^@/(.*)$': '<rootDir>/src/$1',
  },
}
