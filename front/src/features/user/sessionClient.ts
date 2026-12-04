import { ApiError, createApiClient, SessionChangedError, type ApiSession } from '../../common/http/api';
import { RequestTimeoutError } from '../../common/http/requestTimeout';
import type { LoginInput, LoginResponse, RefreshTransport } from './login';
import { login as requestLogin } from './login';
import { createCookieLogoutGuard, createSessionQueue, logoutSession, restoreSession, SessionConnectionError, storeLoginResponse, type RefreshTokenStorage } from './session';
import {
  requestSocialLogin,
  type SocialLoginInput,
  type SocialLoginResponse,
  type SocialProviderKey,
} from '../auth/socialLogin';

export type User = {
  uuid: string;
  displayName: string | null;
  accountType: 'GUEST' | 'MEMBER' | 'OPERATOR' | 'PARTNER';
};

export type UserSessionState = {
  version: number;
  accessToken: string | null;
  user: User | null;
  points: number | null;
  isRestoring: boolean;
  restoreError: string | null;
  sessionExpired: boolean;
  /** Present while a web logout is waiting for confirmation from the API. */
  logoutPending?: boolean;
};

type SessionClientOptions = {
  baseUrl: string;
  storage: RefreshTokenStorage;
  fetcher?: typeof fetch;
  refreshTransport?: RefreshTransport;
  loginRequest?: (input: LoginInput, fetcher?: typeof fetch, transport?: RefreshTransport) => Promise<LoginResponse>;
  socialLoginRequest?: typeof requestSocialLogin;
};

function userSession(response: LoginResponse): Pick<UserSessionState, 'user' | 'points' | 'accessToken'> {
  const { uuid, displayName, accountType, availablePoints, accessToken } = response;
  return { user: { uuid, displayName, accountType }, points: availablePoints, accessToken };
}

function transientRefreshError(error: unknown) {
  return error instanceof SessionConnectionError || error instanceof RequestTimeoutError
    || (error instanceof ApiError && (error.status >= 500 || error.status === 429));
}

export function createSessionClient({ baseUrl, storage, fetcher = fetch, refreshTransport = 'body', loginRequest = requestLogin, socialLoginRequest = requestSocialLogin }: SessionClientOptions) {
  const queue = createSessionQueue();
  const cookieGuard = refreshTransport === 'cookie' ? createCookieLogoutGuard(baseUrl) : null;
  const enqueue = <T,>(operation: () => Promise<T>) =>
    queue.enqueue(() => cookieGuard ? cookieGuard.run(operation) : operation());
  const listeners = new Set<() => void>();
  const state: UserSessionState = {
    version: 0,
    accessToken: null,
    user: null,
    points: null,
    isRestoring: true,
    restoreError: null,
    sessionExpired: false,
  };
  let restoration: Promise<void> | null = null;
  let initialized = false;
  let failedRefresh: { error: unknown; nextAttempt: number } | null = null;
  let retryRestore = false;
  let pendingLogoutRequest: Promise<void> | null = null;
  const refreshes = new Map<number, { accessToken: string; promise: Promise<void> }>();

  function notify() { for (const listener of listeners) listener(); }
  function patch(values: Partial<UserSessionState>) {
    Object.assign(state, values);
    notify();
  }
  function clearSession(sessionExpired: boolean) {
    retryRestore = false;
    failedRefresh = null;
    state.version += 1;
    patch({ user: null, points: null, accessToken: null, sessionExpired, restoreError: null });
  }
  function currentUserSession(response: LoginResponse) {
    retryRestore = false;
    failedRefresh = null;
    patch({ ...userSession(response), restoreError: null });
  }
  function applyRefreshedSession(response: LoginResponse, version: number) {
    if (state.version !== version) throw new SessionChangedError();
    if (refreshTransport === 'cookie' && state.user !== null && response.uuid !== state.user.uuid) {
      clearSession(true);
      throw new SessionChangedError();
    }
    currentUserSession(response);
  }
  function getSessionState() {
    return { version: state.version, accessToken: state.accessToken };
  }

  function observeCookieLogout(pending: boolean) {
    if (pending && !state.logoutPending) {
      state.version += 1;
      retryRestore = false;
      failedRefresh = null;
      patch({ logoutPending: true, user: null, points: null, accessToken: null, sessionExpired: false, restoreError: null });
    } else if (!pending && state.logoutPending) {
      patch({ logoutPending: false, restoreError: null });
    }
  }

  function syncCookieLogout() {
    if (cookieGuard) observeCookieLogout(cookieGuard.isPending());
    return state.logoutPending === true;
  }

  async function confirmCookieLogout() {
    if (!cookieGuard || !syncCookieLogout()) return;
    await logoutSession(storage, fetcher, baseUrl, 'cookie');
    cookieGuard.setPending(false);
    observeCookieLogout(false);
  }

  async function initialize(background = false): Promise<void> {
    if (restoration !== null) return restoration;
    const pendingAtStart = syncCookieLogout();
    const version = state.version;
    if (!background) patch({ isRestoring: true, restoreError: null });
    restoration = enqueue(async () => {
      try {
        if (pendingAtStart || syncCookieLogout()) { await confirmCookieLogout(); return; }
        if (version !== state.version) return;
        if (cookieGuard && state.user === null && !cookieGuard.canRestore()) return;
        const response = await restoreSession(storage, fetcher, baseUrl, refreshTransport);
        if (!syncCookieLogout() && version === state.version) {
          retryRestore = false;
          failedRefresh = null;
          if (response === null && state.user !== null) clearSession(true);
          else if (response === null) patch({ user: null, points: null, accessToken: null, restoreError: null });
          else applyRefreshedSession(response, version);
        }
      } catch (error) {
        if (version === state.version) {
          if (error instanceof ApiError && error.status === 401) {
            clearSession(true);
          } else {
            retryRestore = transientRefreshError(error);
          }
          patch({ restoreError: error instanceof Error ? error.message : '세션을 복원하지 못했습니다.' });
        }
      } finally {
        initialized = true;
        patch({ isRestoring: false });
      }
    }).finally(() => { restoration = null; });
    return restoration;
  }

  async function expire(version: number, cause?: unknown): Promise<void> {
    if (state.version !== version) return;
    if (cookieGuard) {
      cookieGuard.setPending(true);
      observeCookieLogout(true);
      patch({ sessionExpired: true });
    } else clearSession(true);
    try {
      await enqueue(() => cookieGuard ? confirmCookieLogout() : storage.remove());
    } catch (error) {
      if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
        Object.defineProperty(cause, 'storageError', { value: error, enumerable: false, configurable: true });
      } else {
        throw error;
      }
    }
  }

  const session: ApiSession = {
    async ready() {
      syncCookieLogout();
      if (restoration !== null) await restoration;
      else if (!initialized) await initialize();
    },
    getSessionState,
    async refreshOnce(version, failedAccess) {
      const existing = refreshes.get(version);
      if (existing?.accessToken === failedAccess) return existing.promise;
      const refresh = enqueue(async () => {
        syncCookieLogout();
        if (state.version !== version) throw new SessionChangedError();
        if (state.accessToken !== failedAccess) return;
        if (failedRefresh && Date.now() < failedRefresh.nextAttempt) throw failedRefresh.error;
        try {
          const response = await restoreSession(storage, fetcher, baseUrl, refreshTransport);
          if (response === null) {
            clearSession(true);
            throw new ApiError(401, 'AUTH_INVALID_TOKEN');
          }
          syncCookieLogout();
          applyRefreshedSession(response, version);
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) {
            if (state.version === version) clearSession(true);
          } else if (!(error instanceof SessionChangedError) && state.version === version) {
            retryRestore = transientRefreshError(error);
            failedRefresh = { error, nextAttempt: retryRestore ? Date.now() + 5_000 : Infinity };
            patch({ restoreError: error instanceof Error ? error.message : '세션을 갱신하지 못했습니다.' });
          }
          throw error;
        }
      });
      const entry = { accessToken: failedAccess, promise: refresh };
      refreshes.set(version, entry);
      void refresh.finally(() => { if (refreshes.get(version) === entry) refreshes.delete(version); }).catch(() => undefined);
      return refresh;
    },
    expire,
  };

  const api = createApiClient({ baseUrl, fetcher, session });

  function startSession<T extends LoginResponse>(request: () => Promise<T>): Promise<T> {
    if (syncCookieLogout()) return Promise.reject(new Error('로그아웃을 완료한 뒤 다시 로그인해 주세요.'));
    retryRestore = false;
    failedRefresh = null;
    state.version += 1;
    patch({ user: null, points: null, accessToken: null, restoreError: null });
    const version = state.version;
    return enqueue(async () => {
      if (syncCookieLogout() || state.version !== version) throw new SessionChangedError();
      const response = await request();
      await storeLoginResponse(response, storage, refreshTransport);
      if (!syncCookieLogout() && state.version === version) {
        currentUserSession(response);
        patch({ sessionExpired: false, restoreError: null, isRestoring: false });
      }
      return response;
    });
  }

  function login(input: LoginInput): Promise<LoginResponse> {
    return startSession(() => loginRequest(input, fetcher, refreshTransport));
  }

  function socialLogin(provider: SocialProviderKey, input: SocialLoginInput): Promise<SocialLoginResponse> {
    return startSession(() => socialLoginRequest(provider, input, fetcher, refreshTransport));
  }

  function logout(): Promise<void> {
    if (cookieGuard) {
      if (pendingLogoutRequest) return pendingLogoutRequest;
      if (state.logoutPending) {
        // Another tab may have confirmed this logout and since signed in again.
        if (!syncCookieLogout()) return Promise.resolve();
      } else {
        cookieGuard.setPending(true);
        observeCookieLogout(true);
      }
      pendingLogoutRequest = enqueue(confirmCookieLogout).finally(() => { pendingLogoutRequest = null; });
      return pendingLogoutRequest;
    }
    clearSession(false);
    const version = state.version;
    return queue.enqueue(async () => {
      try {
        await logoutSession(storage, fetcher, baseUrl, refreshTransport);
      } finally {
        if (state.version === version) patch({ user: null, points: null, accessToken: null });
      }
    });
  }

  return {
    apiRequest: api.request,
    initialize,
    recover() {
      if (syncCookieLogout()) return pendingLogoutRequest ?? initialize(true);
      if (!retryRestore) return Promise.resolve();
      if (!state.accessToken) return initialize(true);
      failedRefresh = null;
      return session.refreshOnce(state.version, state.accessToken);
    },
    needsRecovery: () => state.logoutPending === true || retryRestore,
    cookieLogoutKey: cookieGuard?.key,
    observeCookieLogout,
    login,
    socialLogin,
    logout,
    getSessionState,
    getUserSessionState: (): UserSessionState => ({ ...state }),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setUser(user: User | null, points: number | null = null) { patch({ user, points: user === null ? null : points }); },
    setPoints(points: number) { if (state.user !== null) patch({ points }); },
    dismissSessionExpired() { patch({ sessionExpired: false }); },
    isCurrentSession(version: number) { return state.version === version; },
  };
}

let activeSessionClient: ReturnType<typeof createSessionClient> | null = null;

export function configureSessionClient(options: SessionClientOptions) {
  if (activeSessionClient === null) {
    activeSessionClient = createSessionClient(options);
    void activeSessionClient.initialize();
  }
  return activeSessionClient;
}

export function apiRequest<T>(path: string, options: Parameters<ReturnType<typeof createApiClient>['request']>[1]): Promise<T> {
  if (activeSessionClient === null) throw new Error('The session client has not been configured.');
  return activeSessionClient.apiRequest<T>(path, options);
}
