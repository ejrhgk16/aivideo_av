import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { readRefreshToken, removeRefreshToken, writeRefreshToken } from '@/common/storage/refreshTokenStorage';
import type { LoginInput, LoginResponse } from './login';
import type { SocialLogin } from '../auth/socialLogin';
import { configureSessionClient, type User, type UserSessionState } from './sessionClient';

export type { User } from './sessionClient';

const sessionClient = configureSessionClient({
  baseUrl: process.env.EXPO_PUBLIC_API_BASE_URL ?? '',
  storage: { read: readRefreshToken, write: writeRefreshToken, remove: removeRefreshToken },
  refreshTransport: Platform.OS === 'web' ? 'cookie' : 'body',
});

type UserContextValue = Omit<UserSessionState, 'version'> & {
  accessToken: string | null;
  sessionVersion: number;
  subtitlesEnabled: boolean;
  preferredSubtitleLanguage: string;
  autoplayNext: boolean;
  setUser: (user: User | null, points?: number | null) => void;
  setPoints: (points: number) => void;
  login: (input: LoginInput) => Promise<LoginResponse>;
  socialLogin: SocialLogin;
  logout: () => Promise<void>;
  dismissSessionExpired: () => void;
  isCurrentSession: (version: number) => boolean;
  setSubtitlesEnabled: (enabled: boolean) => void;
  setPreferredSubtitleLanguage: (languageCode: string) => void;
  setAutoplayNext: (enabled: boolean) => void;
};

const UserContext = createContext<UserContextValue | null>(null);

export function UserProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<UserSessionState>(() => sessionClient.getUserSessionState());
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [preferredSubtitleLanguage, setPreferredSubtitleLanguage] = useState('ko');
  const [autoplayNext, setAutoplayNext] = useState(false);

  useEffect(() => {
    const update = () => setSession(sessionClient.getUserSessionState());
    const unsubscribe = sessionClient.subscribe(update);
    update();
    return unsubscribe;
  }, []);

  useEffect(() => {
    const recover = () => { void sessionClient.recover().catch(() => undefined); };
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') recover();
    });
    if (Platform.OS !== 'web' || typeof window === 'undefined') return () => foreground.remove();
    const observeLogout = (event: StorageEvent) => {
      if (event.key === sessionClient.cookieLogoutKey) {
        const intent = event.newValue;
        sessionClient.observeCookieLogout(intent === 'pending' || intent === 'login-required' ? intent : null);
      }
    };
    window.addEventListener('online', recover);
    window.addEventListener('storage', observeLogout);
    return () => {
      foreground.remove();
      window.removeEventListener('online', recover);
      window.removeEventListener('storage', observeLogout);
    };
  }, []);

  const needsRecovery = sessionClient.needsRecovery();
  useEffect(() => {
    if (!needsRecovery) return;
    let cancelled = false;
    let delay = 5_000;
    const retry = async () => {
      if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') {
        try { await sessionClient.recover(); } catch { /* Keep the pending logout locked until confirmed. */ }
      }
      if (!cancelled && sessionClient.needsRecovery()) {
        delay = Math.min(delay * 2, 60_000);
        timer = setTimeout(retry, delay);
      }
    };
    let timer = setTimeout(retry, delay);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [needsRecovery]);

  const setUser = useCallback((user: User | null, points: number | null = null) => sessionClient.setUser(user, points), []);
  const setPoints = useCallback((points: number) => sessionClient.setPoints(points), []);
  const login = useCallback((input: LoginInput) => sessionClient.login(input), []);
  const socialLogin = useCallback<SocialLogin>((provider, input) => sessionClient.socialLogin(provider, input), []);
  const logout = useCallback(() => sessionClient.logout(), []);
  const dismissSessionExpired = useCallback(() => sessionClient.dismissSessionExpired(), []);
  const isCurrentSession = useCallback((version: number) => sessionClient.isCurrentSession(version), []);

  const value = useMemo(() => ({
    ...session,
    accessToken: session.accessToken,
    sessionVersion: session.version,
    subtitlesEnabled,
    preferredSubtitleLanguage,
    autoplayNext,
    setUser,
    setPoints,
    login,
    socialLogin,
    logout,
    dismissSessionExpired,
    isCurrentSession,
    setSubtitlesEnabled,
    setPreferredSubtitleLanguage,
    setAutoplayNext,
  }), [session, subtitlesEnabled, preferredSubtitleLanguage, autoplayNext, setUser, setPoints, login, socialLogin, logout, dismissSessionExpired, isCurrentSession]);

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === null) throw new Error('useUser must be used within UserProvider');
  return context;
}
