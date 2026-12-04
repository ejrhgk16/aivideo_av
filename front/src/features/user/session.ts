import { ApiError, readApiError } from '../../common/http/api';
import { RequestTimeoutError, withRequestTimeout } from '../../common/http/requestTimeout';
import type { LoginResponse, RefreshTransport } from './login';

export type RefreshTokenStorage = {
  read: () => Promise<string | null>;
  write: (token: string) => Promise<void>;
  remove: () => Promise<void>;
};

/** Only a logout intent is persisted here. The refresh token remains in its HTTP-only cookie. */
export function createCookieLogoutGuard(baseUrl: string) {
  const key = `peeka.logout:${baseUrl.replace(/\/+$/, '')}`;
  let pendingInMemory = false;
  let automaticRestoreAllowed: boolean | undefined;

  function hasCookieFlag(name: string) {
    try {
      const flag = encodeURIComponent(name) + '=pending';
      return document.cookie.split(';').some(part => part.trim() === flag);
    } catch { return false; }
  }

  function writeFlag(name: string, enabled: boolean) {
    try {
      if (enabled) {
        window.localStorage.setItem(name, 'pending');
        if (window.localStorage.getItem(name) === 'pending') return true;
      } else window.localStorage.removeItem(name);
    } catch { /* Quota exhaustion and browser privacy settings can reject writes. */ }
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      // Outlive the 14-day refresh cookie, including a browser restart.
      document.cookie = `${encodeURIComponent(name)}=${enabled ? 'pending' : ''}; Path=/; SameSite=Strict; Max-Age=${enabled ? 31536000 : 0}${secure}`;
      return enabled && hasCookieFlag(name);
    } catch { return false; }
  }

  return {
    key,
    isPending() {
      if (pendingInMemory || hasCookieFlag(key)) return true;
      try { return window.localStorage.getItem(key) === 'pending'; }
      catch { return false; }
    },
    canRestore() {
      if (automaticRestoreAllowed === undefined) {
        // Read access can survive a write quota failure. Verify a marker can
        // actually be saved before using an existing HTTP-only session cookie.
        const probe = key + '.probe';
        automaticRestoreAllowed = writeFlag(probe, true);
        if (automaticRestoreAllowed) writeFlag(probe, false);
      }
      return automaticRestoreAllowed;
    },
    setPending(pending: boolean) {
      const persisted = writeFlag(key, pending);
      pendingInMemory = pending && !persisted;
    },
    async run<T>(operation: () => Promise<T>): Promise<T> {
      if (typeof navigator !== 'undefined' && navigator.locks) {
        return navigator.locks.request(key, operation);
      }
      return operation();
    },
  };
}

// A transport failure can be retried after connectivity returns. Token storage and
// malformed successful responses are different: rotation may already have succeeded.
export class SessionConnectionError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : '서버에 연결하지 못했어요.', { cause });
  }
}

async function post(path: 'refresh' | 'logout', body: object, fetcher: typeof fetch, configuredBaseUrl?: string, transport: RefreshTransport = 'body'): Promise<LoginResponse | null> {
  const baseUrl = configuredBaseUrl ?? process.env.EXPO_PUBLIC_API_BASE_URL;
  if (!baseUrl) throw new Error('EXPO_PUBLIC_API_BASE_URL must be set to manage the session.');
  try {
    return await withRequestTimeout(async signal => {
      const response = await fetcher(`${baseUrl.replace(/\/+$/, '')}/auth/${path}`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...(transport === 'cookie' ? { 'X-Auth-Transport': 'cookie' } : {}),
        },
        body: JSON.stringify(body),
        ...(transport === 'cookie' ? { credentials: 'include' as const } : {}),
      });
      if (!response.ok) throw await readApiError(response);
      if (path === 'logout' || response.status === 204) return null;
      return await response.json() as LoginResponse;
    });
  } catch (error) {
    if (error instanceof ApiError || error instanceof SyntaxError || error instanceof RequestTimeoutError) throw error;
    throw new SessionConnectionError(error);
  }
}

export async function storeLoginResponse(response: LoginResponse, storage: RefreshTokenStorage, transport: RefreshTransport = 'body') {
  if (transport === 'body') {
    if (typeof response.refreshToken !== 'string' || !response.refreshToken.trim()) {
      throw new Error('Refresh token is missing from the native session response.');
    }
    await storage.write(response.refreshToken);
  }
  return response;
}

export async function restoreSession(
  storage: RefreshTokenStorage,
  fetcher: typeof fetch = fetch,
  baseUrl?: string,
  transport: RefreshTransport = 'body',
): Promise<LoginResponse | null> {
  if (transport === 'cookie') {
    return post('refresh', {}, fetcher, baseUrl, transport);
  }

  const refreshToken = await storage.read();
  if (refreshToken === null) return null;

  let session: LoginResponse | null;
  try {
    session = await post('refresh', { refreshToken }, fetcher, baseUrl);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      try { await storage.remove(); } catch (storageError) {
        Object.defineProperty(error, 'storageError', { value: storageError, enumerable: false });
      }
    }
    throw error;
  }

  if (typeof session?.refreshToken !== 'string' || !session.refreshToken.trim()) {
    throw new Error('Refresh token is missing from the native session response.');
  }
  await storage.write(session.refreshToken);
  return session;
}

export async function logoutSession(storage: RefreshTokenStorage, fetcher: typeof fetch = fetch, baseUrl?: string, transport: RefreshTransport = 'body') {
  if (transport === 'cookie') {
    await post('logout', {}, fetcher, baseUrl, transport);
    return;
  }

  try {
    const refreshToken = await storage.read();
    if (refreshToken !== null) await post('logout', { refreshToken }, fetcher, baseUrl);
  } finally {
    await storage.remove();
  }
}

export function createSessionQueue() {
  let queued = Promise.resolve();
  return {
    enqueue<T>(operation: () => Promise<T>): Promise<T> {
      const next = queued.then(operation, operation);
      queued = next.then(() => undefined, () => undefined);
      return next;
    },
  };
}

export function createRestoreOnce<T>(operation: () => Promise<T>): () => Promise<T> {
  let restoration: Promise<T> | null = null;
  return () => restoration ??= operation();
}
