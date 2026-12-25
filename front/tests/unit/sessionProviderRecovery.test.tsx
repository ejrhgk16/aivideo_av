import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { writeRefreshToken } from '@/common/storage/refreshTokenStorage';
import type { LoginResponse } from '@/features/user/login';

jest.mock('@/common/storage/refreshTokenStorage', () => ({
  readRefreshToken: jest.fn(async () => 'saved-refresh'),
  writeRefreshToken: jest.fn(async () => undefined),
  removeRefreshToken: jest.fn(async () => undefined),
}));

test('an offline launch restores the saved member when the native app returns to the foreground', async () => {
  jest.replaceProperty(process, 'env', { ...process.env, EXPO_PUBLIC_API_BASE_URL: 'https://api.peeka.test' });
  const member: LoginResponse = {
    uuid: 'member-a', displayName: '기존 회원', accountType: 'MEMBER', availablePoints: 40,
    accessToken: 'fresh-access', refreshToken: 'rotated-refresh', expiresIn: 900,
  };
  const fetcher = jest.spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => member } as Response);

  // The provider starts restoring on import, after the network and token storage are ready.
  const { UserProvider, useUser } = jest.requireActual<typeof import('@/features/user/UserProvider')>('@/features/user/UserProvider');
  const { result } = renderHook(useUser, { wrapper: UserProvider });
  await waitFor(() => expect(result.current.restoreError).toBe('offline'));
  expect(result.current.user).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);

  const subscription = jest.mocked(AppState.addEventListener).mock.calls.find(([event]) => event === 'change');
  if (!subscription) throw new Error('Missing AppState change listener');
  const [, changeAppState] = subscription;
  await act(async () => { changeAppState('background'); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { changeAppState('active'); });

  expect(result.current.user?.uuid).toBe(member.uuid);
  expect(result.current.points).toBe(40);
  expect(result.current.restoreError).toBeNull();
  expect(writeRefreshToken).toHaveBeenCalledWith('rotated-refresh');
  expect(fetcher).toHaveBeenCalledTimes(2);
});
