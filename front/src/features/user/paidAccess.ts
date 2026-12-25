import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/common/http/api';
import { getErrorMessage } from '@/common/http/errorMessages';
import { useUser } from './UserProvider';
import { getPaidProfile, requestGuardianConsent, type GuardianConsent } from './guardianConsent';

type Status = 'loading' | 'allowed' | 'onboarding' | 'guardian' | 'error';
type Access = { status: Status; guardianStatus: GuardianConsent['status'] | null };
const loading: Access = { status: 'loading', guardianStatus: null };

function fromConsent(consent: GuardianConsent): Access {
  if (typeof consent?.required !== 'boolean' || typeof consent.underAge !== 'boolean'
    || !['NONE', 'PENDING', 'GRANTED'].includes(consent.status)) {
    throw new Error('Invalid guardian consent');
  }
  return { status: consent.required ? 'guardian' : 'allowed', guardianStatus: consent.status };
}

/** Check the server's decision when a signed-in user enters a paid flow. */
export function usePaidAccess(active = true) {
  const { user, sessionVersion, isRestoring, isCurrentSession } = useUser();
  const uuid = user?.uuid;
  const key = active && uuid && !isRestoring ? `${sessionVersion}:${uuid}` : null;
  const [result, setResult] = useState<(Access & { key: string; errorMessage?: string }) | null>(null);
  const [requesting, setRequesting] = useState(false);
  const revision = useRef(0);
  const sending = useRef(false);
  const access = result && result.key === key ? result : loading;

  const handleError = useCallback((error: unknown) => {
    if (!key || !isCurrentSession(sessionVersion) || !(error instanceof ApiError) || error.status !== 403) return false;
    const onboarding = error.errorCode === 'ONBOARDING_REQUIRED';
    if (!onboarding && error.errorCode !== 'GUARDIAN_CONSENT_REQUIRED') return false;
    ++revision.current;
    sending.current = false;
    setRequesting(false);
    setResult({ key, status: onboarding ? 'onboarding' : 'guardian', guardianStatus: null });
    return true;
  }, [key, isCurrentSession, sessionVersion]);

  const retry = useCallback(async () => {
    if (!key || sending.current) return;
    const id = ++revision.current;
    setResult({ key, ...loading });
    try {
      const profile = await getPaidProfile();
      if (id !== revision.current || !isCurrentSession(sessionVersion)) return;
      if (profile.uuid !== uuid || typeof profile.onboardingRequired !== 'boolean') throw new Error('Invalid paid profile');
      const next: Access = profile.onboardingRequired
        ? { status: 'onboarding', guardianStatus: null }
        : fromConsent(profile.guardianConsent);
      setResult({ key, ...next });
    } catch (error) {
      if (id === revision.current && isCurrentSession(sessionVersion) && !handleError(error)) {
        setResult({ key, status: 'error', guardianStatus: null, errorMessage: getErrorMessage(error) });
      }
    }
  }, [key, uuid, isCurrentSession, sessionVersion, handleError]);

  useEffect(() => {
    setRequesting(false);
    setResult(null);
    void retry();
    return () => { ++revision.current; sending.current = false; };
  }, [retry]);

  const requestConsent = async () => {
    if (!key || access.status !== 'guardian' || access.guardianStatus === 'PENDING' || sending.current || !isCurrentSession(sessionVersion)) return;
    const id = ++revision.current;
    sending.current = true;
    setRequesting(true);
    try {
      const consent = await requestGuardianConsent();
      if (id === revision.current && isCurrentSession(sessionVersion)) setResult({ key, ...fromConsent(consent) });
    } catch (error) {
      if (id === revision.current && isCurrentSession(sessionVersion) && !handleError(error)) {
        setResult({ key, ...access, errorMessage: getErrorMessage(error) });
      }
    } finally {
      if (isCurrentSession(sessionVersion) && sending.current && id === revision.current) {
        sending.current = false;
        setRequesting(false);
      }
    }
  };

  return { ...access, retry, requestConsent, handleError, requesting, errorMessage: result?.key === key ? result?.errorMessage ?? null : null };
}
