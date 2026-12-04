const expoTransform = require('jest-expo/jest-preset').transform;
const babelTransformKey = Object.keys(expoTransform).find((key) =>
  Array.isArray(expoTransform[key]) && expoTransform[key][0] === 'babel-jest'
);

// @react-native/jest-preset의 mock.js는 Flow 타입($Flow$ModuleRef 등)을 담고 있다.
// jest-expo의 babel-preset-expo가 의존성 조합에 따라 이 파일을 파싱하지 못하면 모든 suite가 로딩 단계에서 실패하므로
// 이 경로만 React Native 공식 babel preset으로 변환한다. Jest는 처음 일치한 transform을 쓰므로 맨 앞에 둔다.
const reactNativeJestPresetTransformKey = 'node_modules[\\\\/]@react-native[\\\\/]jest-preset[\\\\/].+\\.js$';
const transform = {
  [reactNativeJestPresetTransformKey]: ['babel-jest', {
    babelrc: false,
    configFile: false,
    presets: [require.resolve('@react-native/babel-preset')],
  }],
  ...expoTransform,
};
if (babelTransformKey) {
  const [babelJest, options] = expoTransform[babelTransformKey];
  transform[babelTransformKey] = [babelJest, {
    ...options,
    caller: { ...options.caller, preserveEnvVars: true },
  }];
}

module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  transform,
  clearMocks: true,
};
