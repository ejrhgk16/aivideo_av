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

beforeEach(() => {
  const key = 'peeka.logout:https://api.peeka.test';
  localStorage.removeItem(key);
  document.cookie = `${encodeURIComponent(key)}=; Path=/; Max-Age=0`;
});

function browser() {
  let online = true;
  let logoutStatus = 204;
  let loginAllowed = true;
  const calls: string[] = [];
  const fetcher = (async (url) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    if (!online) throw new TypeError('offline');
    return path === '/auth/logout'
      ? { ok: logoutStatus >= 200 && logoutStatus < 300, status: logoutStatus, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => profile };
  }) as typeof fetch;
  const createTab = () => createSessionClient({
    baseUrl: 'https://api.peeka.test', refreshTransport: 'cookie', fetcher,
    storage: { read: async () => null, write: async () => {}, remove: async () => {} },
    loginRequest: async () => {
      if (!loginAllowed) throw new Error('invalid credentials');
      return profile;
    },
  });
  return { createTab, calls, setOnline: (value: boolean) => { online = value; },
    setLogoutStatus: (status: number) => { logoutStatus = status; },
    setLoginAllowed: (allowed: boolean) => { loginAllowed = allowed; } };
}

test.each([200, 204, 401])('logout response %i ends the cookie session without a further retry', async status => {
  const { createTab, calls, setLogoutStatus } = browser();
  const tab = createTab();
  await tab.initialize();
  setLogoutStatus(status);
  await expect(tab.logout()).resolves.toBeUndefined();
  expect(tab.needsRecovery()).toBe(false);
  await tab.recover();
  expect(calls).toEqual(['/auth/refresh', '/auth/logout']);
});

test.each([408, 429, 503])('temporary logout response %i retries logout before permitting cookie restoration', async status => {
  const { createTab, calls, setLogoutStatus } = browser();
  const tab = createTab();
  await tab.initialize();
  setLogoutStatus(status);
  await expect(tab.logout()).rejects.toMatchObject({ status });
  expect(tab.needsRecovery()).toBe(true);
  setLogoutStatus(204);
  await tab.recover();
  expect(tab.needsRecovery()).toBe(false);
  expect(calls).toEqual(['/auth/refresh', '/auth/logout', '/auth/logout']);
});

test.each([400, 403, 404])('unconfirmed non-transient logout response %i disables cookie restoration until a successful explicit login', async status => {
  if (status === 403) jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('disabled'); });
  const { createTab, calls, setLogoutStatus, setLoginAllowed } = browser();
  const tab = createTab();
  await tab.initialize();
  setLogoutStatus(status);
  await expect(tab.logout()).rejects.toMatchObject({ status });
  expect(tab.needsRecovery()).toBe(false);
  await expect(tab.logout()).rejects.toThrow('다시 로그인');
  await tab.recover();
  const reload = createTab();
  await reload.initialize();
  expect(reload.getUserSessionState().user).toBeNull();
  setLoginAllowed(false);
  const credentials = { loginId: 'member', password: 'test' };
  await expect(reload.login(credentials)).rejects.toThrow('invalid credentials');
  const next = createTab();
  await next.initialize();
  expect(next.getUserSessionState().user).toBeNull();
  expect(calls).toEqual(['/auth/refresh', '/auth/logout']);
  setLoginAllowed(true);
  await next.login(credentials);
  expect(next.getUserSessionState().user?.uuid).toBe(profile.uuid);
  await createTab().initialize();
  expect(calls).toEqual(['/auth/refresh', '/auth/logout', '/auth/refresh']);
});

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
