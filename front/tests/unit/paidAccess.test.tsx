import { act, renderHook, waitFor } from '@testing-library/react-native';
import { ApiError } from '@/common/http/api';
import { getPaidProfile, requestGuardianConsent, type GuardianConsent, type PaidProfile } from '@/features/user/guardianConsent';
import { usePaidAccess } from '@/features/user/paidAccess';

let mockSessionVersion = 1;
const mockIsCurrentSession = (version: number) => version === mockSessionVersion;
jest.mock('@/features/user/UserProvider', () => ({
  useUser: () => ({
    user: { uuid: `user-${mockSessionVersion}` }, sessionVersion: mockSessionVersion,
    isRestoring: false, isCurrentSession: mockIsCurrentSession,
  }),
}));
jest.mock('@/features/user/guardianConsent', () => ({
  getPaidProfile: jest.fn(), requestGuardianConsent: jest.fn(),
}));

const consentNeeded: GuardianConsent = { underAge: true, status: 'NONE', required: true };
const pending: GuardianConsent = { ...consentNeeded, status: 'PENDING' };
const granted: GuardianConsent = { underAge: true, status: 'GRANTED', required: false };
const profile = (guardianConsent: GuardianConsent, uuid = 'user-1'): PaidProfile =>
  ({ uuid, onboardingRequired: false, guardianConsent });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

beforeEach(() => {
  mockSessionVersion = 1;
  jest.mocked(getPaidProfile).mockReset();
  jest.mocked(requestGuardianConsent).mockReset();
});

test('switching accounts ignores a late profile that would unlock the previous account', async () => {
  const oldProfile = deferred<PaidProfile>();
  jest.mocked(getPaidProfile).mockReturnValueOnce(oldProfile.promise).mockResolvedValueOnce(profile(pending, 'user-2'));
  const view = renderHook(() => usePaidAccess());
  mockSessionVersion = 2;
  view.rerender({});
  await waitFor(() => expect(view.result.current.guardianStatus).toBe('PENDING'));
  await act(async () => oldProfile.resolve(profile(granted)));
  expect(view.result.current).toMatchObject({ status: 'guardian', guardianStatus: 'PENDING' });
});

test('switching accounts ignores the former account’s late consent result', async () => {
  const oldConsent = deferred<GuardianConsent>();
  jest.mocked(getPaidProfile).mockResolvedValueOnce(profile(consentNeeded)).mockResolvedValueOnce(profile(consentNeeded, 'user-2'));
  jest.mocked(requestGuardianConsent).mockReturnValueOnce(oldConsent.promise);
  const view = renderHook(() => usePaidAccess());
  await waitFor(() => expect(view.result.current.status).toBe('guardian'));
  act(() => { void view.result.current.requestConsent(); });
  expect(view.result.current.requesting).toBe(true);
  mockSessionVersion = 2;
  view.rerender({});
  await waitFor(() => expect(view.result.current.guardianStatus).toBe('NONE'));
  await act(async () => oldConsent.resolve(granted));
  expect(view.result.current).toMatchObject({ status: 'guardian', guardianStatus: 'NONE', requesting: false });
});

test('pending consent blocks duplicate submissions until a fresh profile confirms approval', async () => {
  jest.mocked(getPaidProfile).mockResolvedValueOnce(profile(pending)).mockResolvedValueOnce(profile(granted));
  const { result } = renderHook(() => usePaidAccess());
  await waitFor(() => expect(result.current.guardianStatus).toBe('PENDING'));
  await act(async () => result.current.requestConsent());
  expect(requestGuardianConsent).not.toHaveBeenCalled();
  await act(async () => result.current.retry());
  expect(getPaidProfile).toHaveBeenCalledTimes(2);
  expect(result.current).toMatchObject({ status: 'allowed', guardianStatus: 'GRANTED' });
});

test('a rejected consent request releases the lock, shows transport failures, and permits a single retry', async () => {
  jest.mocked(getPaidProfile).mockResolvedValueOnce(profile(consentNeeded));
  const second = deferred<GuardianConsent>();
  jest.mocked(requestGuardianConsent)
    .mockRejectedValueOnce(new ApiError(403, 'GUARDIAN_CONSENT_REQUIRED'))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockReturnValueOnce(second.promise);
  const { result } = renderHook(() => usePaidAccess());
  await waitFor(() => expect(result.current.status).toBe('guardian'));
  await act(async () => result.current.requestConsent());
  expect(result.current).toMatchObject({ status: 'guardian', requesting: false });
  await act(async () => result.current.requestConsent());
  expect(result.current).toMatchObject({ status: 'guardian', requesting: false, errorMessage: '네트워크 연결을 확인하고 다시 시도해 주세요.' });
  const request = result.current.requestConsent;
  act(() => { void request(); void request(); });
  expect(requestGuardianConsent).toHaveBeenCalledTimes(3);
  expect(result.current.requesting).toBe(true);
  await act(async () => second.resolve(pending));
  expect(result.current).toMatchObject({ status: 'guardian', guardianStatus: 'PENDING', requesting: false, errorMessage: null });
});

test.each([
  ['a different user', profile(granted, 'user-2')],
  ['missing onboarding state', { uuid: 'user-1', guardianConsent: granted }],
  ['missing guardian consent', { uuid: 'user-1', onboardingRequired: false }],
  ['incomplete guardian consent', { ...profile(granted), guardianConsent: { required: false } }],
  ['an unknown consent status', { ...profile(granted), guardianConsent: { ...granted, status: 'UNKNOWN' } }],
] as const)('a profile with %s keeps the paid actions unavailable', async (_label, payload) => {
  // The API type describes a valid response; these are malformed responses arriving over the wire.
  jest.mocked(getPaidProfile).mockResolvedValueOnce(payload as PaidProfile);
  const { result } = renderHook(() => usePaidAccess());
  await waitFor(() => expect(result.current.status).toBe('error'));
  await act(async () => result.current.requestConsent());
  expect(requestGuardianConsent).not.toHaveBeenCalled();
});
