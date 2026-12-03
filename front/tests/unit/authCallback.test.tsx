import React from 'react';
import { Text } from 'react-native';
import { screen } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import AuthCallbackRoute from '@/app/auth/callback';
import { takePendingSocialLogin } from '@/features/auth/socialLoginFlow';

jest.mock('@/features/auth/socialLoginFlow', () => ({
  beginSocialLogin: jest.fn(),
  takePendingSocialLogin: jest.fn(),
}));

jest.mock('@/features/user/UserProvider', () => {
  const context = { socialLogin: jest.fn() };
  return { useUser: jest.fn(() => context), __callbackTestContext: context };
});

const context = jest.requireMock('@/features/user/UserProvider').__callbackTestContext as { socialLogin: jest.Mock };
const mockTakePending = takePendingSocialLogin as jest.MockedFunction<typeof takePendingSocialLogin>;
const pending = {
  provider: 'naver' as const,
  state: 'signed-state',
  redirectUri: 'http://localhost:8081/auth/callback',
  codeVerifier: 'a'.repeat(64),
};

function renderCallback(query: string) {
  return renderRouter({
    _layout: () => <Stack screenOptions={{ animation: 'none' }} />,
    index: () => <Text>홈 화면</Text>,
    'auth/login': () => <Text>로그인 화면</Text>,
    'auth/onboarding': () => <Text>첫 이용 설정 화면</Text>,
    'auth/callback': AuthCallbackRoute,
  }, { initialUrl: `/auth/callback${query}` });
}

test('exchanges a matching provider result once and opens onboarding for a new member', async () => {
  mockTakePending.mockReturnValueOnce(pending);
  context.socialLogin.mockResolvedValueOnce({ onboardingRequired: true });
  const view = renderCallback('?code=abc&state=signed-state');

  expect(await screen.findByText('첫 이용 설정 화면')).toBeOnTheScreen();
  expect(view.getPathname()).toBe('/auth/onboarding');
  expect(mockTakePending).toHaveBeenCalledTimes(1);
  expect(context.socialLogin).toHaveBeenCalledWith('naver', {
    code: 'abc', state: 'signed-state', redirectUri: pending.redirectUri, codeVerifier: pending.codeVerifier,
  });
});

test('a returning member goes home', async () => {
  mockTakePending.mockReturnValueOnce(pending);
  context.socialLogin.mockResolvedValueOnce({ onboardingRequired: false });
  const view = renderCallback('?code=abc&state=signed-state');
  expect(await screen.findByText('홈 화면')).toBeOnTheScreen();
  expect(view.getPathname()).toBe('/');
});

test.each([
  ['?code=abc&state=forged', '로그인 요청이 맞지 않아요. 다시 시도해 주세요.'],
  ['?error=access_denied&state=signed-state', '로그인을 취소했어요.'],
])('shows an error without exchanging for %s', async (query, message) => {
  mockTakePending.mockReturnValueOnce(pending);
  renderCallback(query);
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '로그인 화면으로' })).toBeOnTheScreen();
  expect(context.socialLogin).not.toHaveBeenCalled();
});

test('a native deep link without a pending web attempt returns to login', async () => {
  mockTakePending.mockReturnValueOnce(null);
  const view = renderCallback('?code=abc&state=signed-state');
  expect(await screen.findByText('로그인 화면')).toBeOnTheScreen();
  expect(view.getPathname()).toBe('/auth/login');
  expect(context.socialLogin).not.toHaveBeenCalled();
});
