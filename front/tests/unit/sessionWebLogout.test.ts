/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://peeka.test/"}
 */
import type { LoginResponse } from '../../src/features/user/login';
import { createSessionClient } from '../../src/features/user/sessionClient';

const profile: LoginResponse = {
  uuid: 'member-a', displayName: '이전 회원', accountType: 'MEMBER', availablePoints: 40,
  accessToken: 'access-a', expiresIn: 900,
};

function browser() {
  let online = true;
  const calls: string[] = [];
  const fetcher = (async (url) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    if (!online) throw new TypeError('offline');
    return path === '/auth/logout'
      ? { ok: true, status: 204 }
      : { ok: true, status: 200, json: async () => profile };
  }) as typeof fetch;
  const createTab = () => createSessionClient({
    baseUrl: 'https://api.peeka.test', refreshTransport: 'cookie', fetcher,
    storage: { read: async () => null, write: async () => {}, remove: async () => {} },
    loginRequest: async () => profile,
  });
  return { createTab, calls, setOnline: (value: boolean) => { online = value; } };
}

test.each(['disabled', 'full'])('a browser with %s localStorage retains pending logout across reload in a first-party cookie', async mode => {
  if (mode === 'disabled') {
    jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('disabled'); });
  } else {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded'); });
  }
  const { createTab, calls, setOnline } = browser();
  const initial = createTab();
  await initial.initialize();
  expect(initial.getUserSessionState().user?.uuid).toBe(profile.uuid);
  setOnline(false);
  await expect(initial.logout()).rejects.toThrow('offline');
  expect(document.cookie).toContain('=pending');

  const reloaded = createTab();
  await reloaded.initialize();
  expect(reloaded.getUserSessionState()).toMatchObject({ user: null, accessToken: null, logoutPending: true });
  setOnline(true);
  await reloaded.recover();
  expect(reloaded.getUserSessionState()).toMatchObject({ user: null, logoutPending: false });
  expect(document.cookie).not.toContain('=pending');
  expect(calls).toEqual(['/auth/refresh', '/auth/logout', '/auth/logout', '/auth/logout']);
});

test('when neither marker survives, a fresh tab requires an explicit login even if an HTTP-only cookie remains', async () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded'); });
  jest.spyOn(Document.prototype, 'cookie', 'set').mockImplementation(() => {});
  const { createTab, calls, setOnline } = browser();
  const first = createTab();
  await first.initialize();
  expect(first.getUserSessionState().user).toBeNull();
  await first.login({ loginId: 'member', password: 'password' });
  expect(first.getUserSessionState().user?.uuid).toBe(profile.uuid);
  setOnline(false);
  await expect(first.logout()).rejects.toThrow('offline');
  setOnline(true);

  const reloaded = createTab();
  await reloaded.initialize();
  await reloaded.recover();
  expect(reloaded.getUserSessionState()).toMatchObject({ user: null, accessToken: null });
  expect(calls).toEqual(['/auth/logout']);
});
