/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'jsdom',
    roots: ['<rootDir>/tests'],
    testPathIgnorePatterns: ['<rootDir>/tests/e2e'],
    moduleNameMapper: {
        '^@utils/(.*)$': '<rootDir>/src/utils/$1',
        '^@sigame/pack-core$': '<rootDir>/packages/pack-core/src/index.ts',
        // Mock CSS/Static assets if imported in TS files
        '\\.(css|less)$': '<rootDir>/tests/__mocks__/styleMock.js',
    },
    transform: {
        '^.+\\.tsx?$': ['ts-jest', {
            tsconfig: {
                module: 'commonjs',
            },
        }],
    },
};
