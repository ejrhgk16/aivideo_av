import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type TransformEntry = string | [string, { presets?: string[] }];

const projectRoot = process.cwd();
const config = require(join(projectRoot, 'jest.config.cjs')) as { transform: Record<string, TransformEntry> };
const expoPreset = require('jest-expo/jest-preset') as { transformIgnorePatterns: string[] };
const babel = require('@babel/core') as {
  transformSync(code: string, options: Record<string, unknown>): { code?: string | null } | null;
};
const mockPath = require.resolve('@react-native/jest-preset/jest/mock.js');

test('React Native jest-preset mock uses the React Native babel preset and is not ignored', () => {
  const firstMatch = Object.entries(config.transform).find(([pattern]) => new RegExp(pattern).test(mockPath));
  expect(firstMatch?.[1]).toEqual(['babel-jest', expect.objectContaining({
    presets: [require.resolve('@react-native/babel-preset')],
  })]);
  expect(expoPreset.transformIgnorePatterns.some((pattern) => new RegExp(pattern).test(mockPath.split('\\').join('/'))))
    .toBe(false);
});

test('React Native jest-preset mock Flow types compile with the configured transform', () => {
  const [, options] = Object.entries(config.transform)
    .find(([pattern]) => new RegExp(pattern).test(mockPath))![1] as [string, Record<string, unknown>];
  const source = readFileSync(mockPath, 'utf8');
  expect(source).toContain('$Flow$ModuleRef');

  const output = babel.transformSync(source, { ...options, filename: mockPath })?.code ?? '';

  expect(output).not.toContain('$Flow$ModuleRef');
  expect(output).toContain('exports');
});
