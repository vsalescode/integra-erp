/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
    // O pacote "cookie" (usado pelo app.inject do Fastify) só é publicado como ESM;
    // o Jest roda em CommonJS, então ele também passa pelo ts-jest.
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true }, diagnostics: false }],
  },
  transformIgnorePatterns: ['node_modules/(?!cookie/)'],
  // Os imports usam ".js" (exigido pelo TypeScript com module nodenext); no teste apontamos para o .ts.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/servidor.ts'],
};
