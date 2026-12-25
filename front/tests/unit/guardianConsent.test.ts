import { getPaidProfile, requestGuardianConsent, type PaidProfile } from '@/features/user/guardianConsent';
import { apiRequest } from '@/features/user/sessionClient';

jest.mock('@/features/user/sessionClient', () => ({ apiRequest: jest.fn() }));

test('reads the signed-in profile and requests consent without sending a user identity or approval status', async () => {
  const profile: PaidProfile = {
    uuid: 'member', onboardingRequired: false,
    guardianConsent: { underAge: true, required: true, status: 'NONE' },
  };
  const pending = { ...profile.guardianConsent, status: 'PENDING' as const };
  jest.mocked(apiRequest).mockResolvedValueOnce(profile).mockResolvedValueOnce(pending);
  await expect(getPaidProfile()).resolves.toEqual(profile);
  await expect(requestGuardianConsent()).resolves.toEqual(pending);
  expect(jest.mocked(apiRequest).mock.calls).toEqual([
    ['/me', { auth: 'required' }],
    ['/me/guardian-consent/request', { auth: 'required', method: 'POST' }],
  ]);
});
