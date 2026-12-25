import { ApiError, readApiError } from '../../common/http/api';
import { RequestTimeoutError, withRequestTimeout } from '../../common/http/requestTimeout';
import type { LoginResponse, RefreshTransport } from './login';

export type RefreshTokenStorage = {
  read: () => Promise<string | null>;
  write: (token: string) => Promise<void>;
  remove: () => Promise<void>;
};

export type CookieLogoutIntent = 'pending' | 'login-required' | null;

function logoutIntent(value: string | null | undefined): CookieLogoutIntent {
  return value === 'pending' || value === 'login-required' ? value : null;
}

/** Only a logout intent is persisted here. The refresh token remains in its HTTP-only cookie. */
export function createCookieLogoutGuard(baseUrl: string) {
  const key = `peeka.logout:${baseUrl.replace(/\/+$/, '')}`;
  let memoryIntent: CookieLogoutIntent = null;
  let automaticRestoreAllowed: boolean | undefined;

  function cookieIntent(name: string): CookieLogoutIntent {
    try {
      const prefix = encodeURIComponent(name) + '=';
      const cookie = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(prefix));
      return logoutIntent(cookie?.slice(prefix.length));
    } catch { return null; }
  }

  function writeIntent(name: string, intent: CookieLogoutIntent) {
    let stored = false;
    try {
      if (intent) window.localStorage.setItem(name, intent);
      else window.localStorage.removeItem(name);
      stored = window.localStorage.getItem(name) === intent;
      if (stored && cookieIntent(name) === null) return true;
    } catch { /* Quota exhaustion and browser privacy settings can reject writes. */ }
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      // Outlive the 14-day refresh cookie, including a browser restart.
      document.cookie = `${encodeURIComponent(name)}=${intent ?? ''}; Path=/; SameSite=Strict; Max-Age=${intent ? 31536000 : 0}${secure}`;
      return stored || cookieIntent(name) === intent;
    } catch { return stored; }
  }

  return {
    key,
    read(): CookieLogoutIntent {
      if (memoryIntent) return memoryIntent;
      const fromCookie = cookieIntent(key);
      let fromStorage: CookieLogoutIntent = null;
      try { fromStorage = logoutIntent(window.localStorage.getItem(key)); } catch { /* Cookie fallback. */ }
      if (fromCookie === 'login-required' || fromStorage === 'login-required') return 'login-required';
      return fromStorage ?? fromCookie;
    },
    canRestore() {
      if (automaticRestoreAllowed === undefined) {
        // Read access can survive a write quota failure. Verify a marker can
        // actually be saved before using an existing HTTP-only session cookie.
        const probe = key + '.probe';
        automaticRestoreAllowed = writeIntent(probe, 'pending');
        if (automaticRestoreAllowed) writeIntent(probe, null);
      }
      return automaticRestoreAllowed;
    },
    set(intent: CookieLogoutIntent) {
      memoryIntent = writeIntent(key, intent) ? null : intent;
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
      if (path === 'logout' && transport === 'cookie' && response.status === 401) return null;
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
