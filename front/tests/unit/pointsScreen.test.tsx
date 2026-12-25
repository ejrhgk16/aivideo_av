import React from 'react';
import { Modal, Platform, StyleSheet, Text } from 'react-native';
import { act, fireEvent, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { renderRouter, testRouter } from 'expo-router/testing-library';
import { getPointHistory, type PointHistoryItem, type PointHistoryPage } from '@/features/economy/pointHistory';
import { completeAdRewardClaim, getAdRewardOffers, getPointBalance, startAdRewardClaim } from '@/features/economy/adRewards';
import { getAdRewardPlayer } from '@/features/economy/adRewardPlayer';
import { useUser, type User } from '@/features/user/UserProvider';
import { getPaidProfile, requestGuardianConsent } from '@/features/user/guardianConsent';
import { PointsScreen } from '@/screens/PointsScreen';
import { palettes } from '@/common/theme/tokens';
import { ApiError } from '@/common/http/api';

jest.mock('@/features/economy/pointHistory', () => ({ getPointHistory: jest.fn() }));
jest.mock('@/features/user/UserProvider', () => ({ useUser: jest.fn() }));
jest.mock('@/features/user/guardianConsent', () => ({ getPaidProfile: jest.fn(), requestGuardianConsent: jest.fn() }));
jest.mock('@/features/economy/adRewards', () => ({
  getPointBalance: jest.fn(), getAdRewardOffers: jest.fn(), startAdRewardClaim: jest.fn(), completeAdRewardClaim: jest.fn(),
}));
jest.mock('@/features/economy/adRewardPlayer', () => ({ getAdRewardPlayer: jest.fn() }));

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const makeUser = (uuid: string): User => ({ uuid, displayName: null, accountType: 'MEMBER' });
const makeSession = (user: User | null, points: number | null, version: number, isRestoring = false): ReturnType<typeof useUser> => ({
  user, points, accessToken: null, isRestoring, restoreError: null,
  sessionExpired: false, sessionVersion: version, subtitlesEnabled: true, preferredSubtitleLanguage: 'ko', autoplayNext: false,
  setUser: jest.fn(), setPoints: jest.fn(), login: jest.fn(), socialLogin: jest.fn(), logout: jest.fn(),
  dismissSessionExpired: jest.fn(), isCurrentSession: (candidate: number) => candidate === version,
  setSubtitlesEnabled: jest.fn(), setPreferredSubtitleLanguage: jest.fn(), setAutoplayNext: jest.fn(),
});

function renderPoints(initial: ReturnType<typeof useUser> = makeSession(makeUser('user-a'), 2000, 1), tab = 'history') {
  let setSession!: React.Dispatch<React.SetStateAction<ReturnType<typeof useUser>>>;
  function Route() {
    const [session, updateSession] = React.useState(initial);
    setSession = updateSession;
    jest.mocked(useUser).mockReturnValue(session);
    return <PointsScreen />;
  }
  const view = renderRouter({
    _layout: () => <Stack screenOptions={{ animation: 'none' }} />,
    index: Route,
    away: () => <Text>다른 화면</Text>,
    'auth/login': () => <Text>로그인 화면</Text>,
    'auth/onboarding': () => <Text>첫 이용 설정 화면</Text>,
    account: () => <Text>계정 화면</Text>,
  }, { initialUrl: tab ? `/?tab=${tab}` : '/' });
  return { ...view, setSession: (next: ReturnType<typeof useUser>) => act(() => setSession(next)) };
}

function installRequests() {
  const requests: Deferred<PointHistoryPage>[] = [];
  const pages: number[] = [];
  jest.mocked(getPointHistory).mockImplementation((page = 1) => {
    const request = deferred<PointHistoryPage>(); requests.push(request); pages.push(page); return request.promise;
  });
  return { requests, pages };
}

afterEach(() => { jest.useRealTimers(); });

const offer = (remainingToday = 5) => ({ uuid: 'offer-1', rewardPoints: 20, dailyLimit: 5, remainingToday });
const claim = { claimUuid: 'claim-1', offerUuid: 'offer-1', rewardPoints: 20, expiresAt: '2026-12-03T00:30:00.000Z',
  ssv: { userId: 'hash', customData: 'claim-1' } };

beforeEach(() => {
  jest.mocked(getPaidProfile).mockResolvedValue({
    uuid: 'user-a', onboardingRequired: false, guardianConsent: { underAge: false, status: 'NONE', required: false },
  });
  jest.mocked(getPointBalance).mockResolvedValue({ availablePoints: 1234 });
  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [offer()] });
  jest.mocked(startAdRewardClaim).mockResolvedValue(claim);
  jest.mocked(completeAdRewardClaim).mockResolvedValue({ claimUuid: 'claim-1', status: 'COMPLETED', rewardPoints: 20, availablePoints: 1254 });
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'simulated', seconds: 5 });
});

const page = (items: PointHistoryItem[], pageNumber = 1, hasNext = false): PointHistoryPage => ({ items, page: pageNumber, hasNext });
const transaction = (uuid: string, transactionType: PointHistoryItem['transactionType'], amount: number, balanceAfter: number,
  episode: PointHistoryItem['episode'] = null, createdAt = '2026-11-03T18:04:00.000Z'): PointHistoryItem =>
  ({ uuid, transactionType, amount, balanceAfter, createdAt, episode });

test('history waits for session restoration and routes anonymous users to login before loading', async () => {
  const requests = installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 2000, 1, true));
  expect(getPointHistory).not.toHaveBeenCalled();
  expect(screen.getByRole('progressbar', { name: '로딩 중' })).toBeBusy();
  expect(screen.getByRole('button', { name: '뒤로 가기' })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: '이용 내역' })).toBeOnTheScreen();
  view.setSession(makeSession(null, null, 2));
  expect(getPointHistory).not.toHaveBeenCalled();
  expect(screen.getByText('로그인이 필요해요')).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('로그인 화면')).toBeOnTheScreen();
  expect(view.getPathname()).toBe('/auth/login');
  testRouter.back();
  view.setSession(makeSession(makeUser('user-a'), 2000, 3, true));
  expect(getPointHistory).not.toHaveBeenCalled();
  view.setSession(makeSession(makeUser('user-a'), 2000, 3, false));
  expect(requests.pages).toEqual([1]);
  view.unmount();
});

test('history shows transaction labels, signed amounts, after-balances, episode details and Seoul time', async () => {
  const { requests } = installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 2000, 1));
  expect(screen.getByRole('progressbar', { name: '로딩 중' })).toBeBusy();
  expect(screen.getByRole('button', { name: '뒤로 가기' })).toBeOnTheScreen();
  expect(screen.getByText('2,000P')).toBeOnTheScreen();
  const items = [
    transaction('purchase', 'PURCHASE', 1000, 1000),
    transaction('ad', 'AD_REWARD', 10, 1010),
    transaction('unlock', 'EPISODE_UNLOCK', -30, 980, { dramaTitle: '달빛 아래', episodeNumber: 2 }),
    transaction('admin', 'ADMIN_ADJUSTMENT', -5, 975),
    transaction('refund', 'REFUND', 30, 1005, null, '2026-11-03T15:00:00.000Z'),
    transaction('midnight', 'AD_REWARD', 1, 1006, null, '2026-11-03T15:00:00.000Z'),
  ];
  await act(async () => { requests[0].resolve(page(items)); await requests[0].promise; });
  for (const label of ['포인트 충전', '광고 보상', '회차 구매', '관리자 조정', '환불']) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  expect(screen.getByText('+1,000P')).toBeOnTheScreen();
  expect(screen.getByText('+10P')).toBeOnTheScreen();
  expect(screen.getByText('-30P')).toBeOnTheScreen();
  expect(screen.getByText('-5P')).toBeOnTheScreen();
  expect(screen.getByText('+30P')).toBeOnTheScreen();
  // 늘어난 금액과 줄어든 금액 모두 기본 글자색이다(초록·빨강 없음).
  for (const amount of ['+1,000P', '-30P']) {
    expect(StyleSheet.flatten(screen.getByText(amount).props.style).color).toBe(palettes.light.text);
  }
  expect(screen.getByText('거래 후 잔액 980P')).toBeOnTheScreen();
  expect(screen.getByText('달빛 아래 · 2화')).toBeOnTheScreen();
  expect(screen.getAllByText('2026.11.04 03:04')).toHaveLength(4);
  expect(screen.getAllByText('2026.11.04 00:00')).toHaveLength(2);
  expect(screen.getByText('2,000P')).toBeOnTheScreen();
  expect(screen.getByText('거래 후 잔액 1,000P')).toBeOnTheScreen();
  expect(view.unmount).toBeDefined();
  view.unmount();
});

test('empty and failed first pages have distinct states and retry page one', async () => {
  const emptyRequests = installRequests();
  const empty = renderPoints();
  await act(async () => { emptyRequests.requests[0].resolve(page([])); await emptyRequests.requests[0].promise; });
  expect(await screen.findByText('포인트 이용 내역이 없어요')).toBeOnTheScreen();
  empty.unmount();

  const retryRequests = installRequests();
  const failed = renderPoints();
  await act(async () => { retryRequests.requests[0].reject(new Error('offline')); try { await retryRequests.requests[0].promise; } catch {} });
  expect(await screen.findByText('이용 내역을 불러오지 못했어요')).toBeOnTheScreen();
  expect(screen.getByText('네트워크 연결을 확인하고 다시 시도해 주세요.')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(retryRequests.pages).toEqual([1, 1]);
  await act(async () => { retryRequests.requests[1].resolve(page([transaction('ok', 'PURCHASE', 100, 100)])); await retryRequests.requests[1].promise; });
  expect(await screen.findByText('포인트 충전')).toBeOnTheScreen();
  failed.unmount();
});

test('pagination prevents duplicate loads, retries the same page, deduplicates UUIDs and stops at the end', async () => {
  const { requests, pages } = installRequests();
  const view = renderPoints();
  const first = transaction('tx-1', 'EPISODE_UNLOCK', -30, 970, { dramaTitle: '작품', episodeNumber: 1 });
  await act(async () => { requests[0].resolve(page([first], 1, true)); await requests[0].promise; });
  const more = screen.getByRole('button', { name: '더 보기' });
  fireEvent.press(more);
  fireEvent.press(more);
  expect(pages).toEqual([1, 2]);
  expect(screen.getByRole('progressbar', { name: '로딩 중' })).toBeBusy();
  expect(screen.getByText('작품 · 1화')).toBeOnTheScreen();
  await act(async () => { requests[1].reject(new Error('offline')); try { await requests[1].promise; } catch {} });
  expect(screen.getByText('작품 · 1화')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(pages).toEqual([1, 2, 2]);
  await act(async () => { requests[2].resolve(page([first, transaction('tx-2', 'AD_REWARD', 10, 980)], 2, false)); await requests[2].promise; });
  expect(screen.getAllByText('회차 구매')).toHaveLength(1);
  expect(screen.getByText('광고 보상')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  view.unmount();
});

test('account changes hide prior rows and discard late responses from the previous account', async () => {
  const { requests, pages } = installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 1234, 1));
  await act(async () => { requests[0].resolve(page([transaction('a-1', 'PURCHASE', 100, 100)], 1, true)); await requests[0].promise; });
  fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(pages).toEqual([1, 2]);
  view.setSession(makeSession(makeUser('user-b'), 4321, 2));
  expect(pages).toEqual([1, 2, 1]);
  expect(screen.queryByText('포인트 충전')).toBeNull();
  expect(screen.getByText('4,321P')).toBeOnTheScreen();
  await act(async () => { requests[1].resolve(page([transaction('a-late', 'PURCHASE', 999, 999)], 2)); await requests[1].promise; });
  expect(screen.queryByText('포인트 충전')).toBeNull();
  await act(async () => { requests[2].resolve(page([transaction('b-1', 'AD_REWARD', 10, 10)])); await requests[2].promise; });
  expect(await screen.findByText('광고 보상')).toBeOnTheScreen();
  view.unmount();
});

test('tab changes, blur and unmount discard stale work, while refocus reloads page one', async () => {
  const tabRequests = installRequests();
  const changedTab = renderPoints();
  fireEvent.press(screen.getByRole('tab', { name: '충전하기' }));
  await act(async () => { tabRequests.requests[0].reject(new Error('late tab error')); try { await tabRequests.requests[0].promise; } catch {} });
  expect(screen.queryByText('late tab error')).toBeNull();
  expect(tabRequests.requests).toHaveLength(1);
  changedTab.unmount();

  const blurRequests = installRequests();
  const blurred = renderPoints();
  testRouter.push('/away');
  testRouter.back();
  expect(blurRequests.pages).toEqual([1, 1]);
  await act(async () => { blurRequests.requests[0].resolve(page([transaction('late', 'PURCHASE', 10, 10)])); await blurRequests.requests[0].promise; });
  expect(screen.getByRole('progressbar', { name: '로딩 중' })).toBeBusy();
  await act(async () => { blurRequests.requests[1].resolve(page([transaction('fresh', 'REFUND', 30, 40)])); await blurRequests.requests[1].promise; });
  expect(await screen.findByText('환불')).toBeOnTheScreen();
  blurred.unmount();

  const unmountRequests = installRequests();
  const unmounted = renderPoints();
  unmounted.unmount();
  await act(async () => { unmountRequests.requests[0].resolve(page([transaction('late', 'PURCHASE', 10, 10)])); await unmountRequests.requests[0].promise; });
});

test('history route parameter changes load history without changing the current point balance', async () => {
  const { requests, pages } = installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 4321, 1), 'charge');
  expect(getPointHistory).not.toHaveBeenCalled();
  expect(screen.getByText('4,321P')).toBeOnTheScreen();
  act(() => testRouter.setParams({ tab: 'history' }));
  expect(view.getSearchParams()).toEqual({ tab: 'history' });
  expect(pages).toEqual([1]);
  expect(screen.getByText('4,321P')).toBeOnTheScreen();
  await act(async () => { requests[0].resolve(page([transaction('old', 'PURCHASE', 100, 100)])); await requests[0].promise; });
  expect(screen.getByText('4,321P')).toBeOnTheScreen();
  expect(screen.getByText('거래 후 잔액 100P')).toBeOnTheScreen();
  view.unmount();
});

test('screen title is "포인트" and the charge and history views use underline tabs', () => {
  installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  expect(screen.getByRole('header', { name: '포인트' })).toBeOnTheScreen();
  expect(screen.queryByText('이야기를 계속하는 방법')).toBeNull();
  const selected = StyleSheet.flatten(screen.getByRole('tab', { name: '충전하기' }).props.style);
  const other = StyleSheet.flatten(screen.getByRole('tab', { name: '이용 내역' }).props.style);
  expect(selected).toMatchObject({ borderBottomWidth: 2, borderBottomColor: palettes.light.text });
  expect(selected.backgroundColor).toBeUndefined();
  expect(other.borderBottomColor).toBe('transparent');
  view.unmount();
});

test.each(['charge', 'history'])('today\'s ad points sit at the top of the %s tab with one segment per daily limit from the API', async (tab) => {
  installRequests();
  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [{ uuid: 'offer-1', rewardPoints: 20, dailyLimit: 6, remainingToday: 4 }] });
  const view = renderPoints(makeSession(makeUser('user-a'), 1200, 1), tab);
  const progress = await screen.findByRole('progressbar', { name: '오늘 받을 수 있는 포인트 80P' });
  expect(progress).toHaveAccessibilityValue({ min: 0, max: 6, now: 2 });
  expect(within(progress).getAllByTestId('today-segment-filled')).toHaveLength(2);
  expect(within(progress).getAllByTestId('today-segment')).toHaveLength(4);
  view.unmount();
});

test('charge tab shows the ad reward from the API, hides the paid charging card and refreshes the balance', async () => {
  const requests = installRequests();
  const session = makeSession(makeUser('user-a'), 1200, 1);
  const view = renderPoints(session, 'charge');
  expect(await screen.findByRole('button', { name: '광고 보고 20P 받기' })).toBeOnTheScreen();
  expect(screen.getByText('오늘 5번 남음')).toBeOnTheScreen();
  expect(screen.getByText('1,200P')).toBeOnTheScreen();
  expect(getPointBalance).toHaveBeenCalledTimes(1);
  expect(session.setPoints).toHaveBeenCalledWith(1234);
  expect(screen.queryByLabelText('포인트 충전 준비 중')).toBeNull();
  expect(screen.queryByText('준비 중')).toBeNull();
  expect(screen.queryByText('결제 충전은 준비 중이에요.')).toBeNull();
  expect(screen.queryByText(/₩/)).toBeNull();
  expect(screen.queryByRole('button', { name: /충전/ })).toBeNull();
  expect(screen.queryByText(/10P/)).toBeNull();
  expect(requests.pages).toEqual([]);
  view.unmount();
});

test('watching the simulated ad starts a claim, completes it after five seconds and applies the server balance', async () => {
  jest.useFakeTimers();
  const input = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  installRequests();
  const session = makeSession(makeUser('user-a'), 1234, 1);
  const view = renderPoints(session, 'charge');
  await act(async () => { await Promise.resolve(); });
  await input.press(screen.getByRole('button', { name: '광고 보고 20P 받기' }));
  expect(startAdRewardClaim).toHaveBeenCalledWith('offer-1');
  expect(screen.getByText('개발용 광고 화면')).toBeOnTheScreen();
  expect(screen.getByText('5초 남음')).toBeOnTheScreen();
  for (let second = 0; second < 5; second += 1) act(() => { jest.advanceTimersByTime(1000); });
  await act(async () => { await Promise.resolve(); });
  expect(completeAdRewardClaim).toHaveBeenCalledWith('claim-1');
  expect(session.setPoints).toHaveBeenLastCalledWith(1254);
  expect(screen.getByText('오늘 4번 남음')).toBeOnTheScreen();
  view.unmount();
});

test('closing the simulated ad early completes nothing and a used-up limit disables the reward', async () => {
  jest.useFakeTimers();
  const input = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await act(async () => { await Promise.resolve(); });
  await input.press(screen.getByRole('button', { name: '광고 보고 20P 받기' }));
  await input.press(screen.getByRole('button', { name: '닫기' }));
  for (let second = 0; second < 5; second += 1) act(() => { jest.advanceTimersByTime(1000); });
  await act(async () => { await Promise.resolve(); });
  expect(completeAdRewardClaim).not.toHaveBeenCalled();
  expect(screen.queryByText('개발용 광고 화면')).toBeNull();
  view.unmount();

  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [offer(0)] });
  const used = renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByRole('button', { name: '광고 보고 20P 받기' })).toBeDisabled();
  expect(screen.getByText('오늘 5번 모두 받았어요 · 내일 다시 받을 수 있어요')).toBeOnTheScreen();
  used.unmount();
});

test('production web without an ad player hides the reward, and anonymous users are sent to login', async () => {
  jest.mocked(getAdRewardPlayer).mockReturnValue(null);
  installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByRole('button', { name: /광고/ })).toBeNull();
  expect(getAdRewardOffers).not.toHaveBeenCalled();
  expect(screen.queryByRole('progressbar', { name: /오늘 받을 수 있는 포인트/ })).toBeNull();
  view.unmount();

  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'simulated', seconds: 5 });
  jest.mocked(getPointBalance).mockClear();
  const anonymous = renderPoints(makeSession(null, null, 2), 'charge');
  expect(screen.getByText('—P')).toBeOnTheScreen();
  expect(getPointBalance).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole('button', { name: '로그인하고 광고 보상 받기' }));
  expect(await screen.findByText('로그인 화면')).toBeOnTheScreen();
  anonymous.unmount();
});

test('an ad reward error from the server is shown under the reward', async () => {
  jest.mocked(startAdRewardClaim).mockRejectedValue(new Error('offline'));
  installRequests();
  const view = renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await userEvent.setup().press(await screen.findByRole('button', { name: '광고 보고 20P 받기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('네트워크 연결을 확인하고 다시 시도해 주세요.');
  view.unmount();
});

test('a minor can request consent and see its pending state without starting an ad', async () => {
  jest.mocked(getPaidProfile).mockResolvedValue({
    uuid: 'user-a', onboardingRequired: false, guardianConsent: { underAge: true, status: 'NONE', required: true },
  });
  jest.mocked(requestGuardianConsent).mockResolvedValue({ underAge: true, status: 'PENDING', required: true });
  renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await userEvent.setup().press(await screen.findByRole('button', { name: '보호자 동의 요청하기' }));
  expect(await screen.findByText('보호자 동의를 기다리고 있어요.')).toBeOnTheScreen();
  expect(requestGuardianConsent).toHaveBeenCalledTimes(1);
  expect(getAdRewardOffers).not.toHaveBeenCalled();
  expect(startAdRewardClaim).not.toHaveBeenCalled();
});

test('a server onboarding denial leads to first-use setup instead of showing an ad', async () => {
  jest.mocked(startAdRewardClaim).mockRejectedValueOnce(new ApiError(403, 'ONBOARDING_REQUIRED'));
  const view = renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  const user = userEvent.setup();
  await user.press(await screen.findByRole('button', { name: '광고 보고 20P 받기' }));
  await user.press(await screen.findByRole('button', { name: '첫 이용 설정하기' }));
  expect(await screen.findByText('첫 이용 설정 화면')).toBeOnTheScreen();
  expect(view.getPathname()).toBe('/auth/onboarding');
  expect(completeAdRewardClaim).not.toHaveBeenCalled();
});

test.each([
  ['the claim', { android: 'claim-android', ios: 'claim-ios' }, { android: 'offer-android', ios: 'offer-ios' }, { android: 'claim-android', ios: 'claim-ios' }],
  ['the offer when the claim has none', undefined, { android: 'offer-android', ios: 'offer-ios' }, { android: 'offer-android', ios: 'offer-ios' }],
  ['nothing when neither has units', undefined, undefined, null],
])('the SDK ad receives the reward ad units from %s', async (_name, claimUnits, offerUnits, expected) => {
  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [{ ...offer(), ...(offerUnits ? { adUnitIds: offerUnits } : {}) }] });
  jest.mocked(startAdRewardClaim).mockResolvedValue({ ...claim, ...(claimUnits ? { adUnitIds: claimUnits } : {}) });
  const show = jest.fn().mockResolvedValue('dismissed');
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await userEvent.setup().press(await screen.findByRole('button', { name: '광고 보고 20P 받기' }));
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  expect(show).toHaveBeenCalledWith(claim.ssv, expect.objectContaining({ aborted: false }), expected);
});

/** 현재 플랫폼에만 단위가 없고 다른 플랫폼에는 있는 보상. */
const otherPlatformOnly = () => (Platform.OS === 'ios' ? { android: 'unit-android', ios: '  ' } : { android: null, ios: 'unit-ios' });

test('an SDK build skips a reward whose ad unit exists only for the other platform', async () => {
  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [
    { uuid: 'offer-bonus', rewardPoints: 50, dailyLimit: 2, remainingToday: 2, adUnitIds: otherPlatformOnly() },
    { ...offer(), adUnitIds: { android: 'unit-android', ios: 'unit-ios' } },
  ] });
  const show = jest.fn().mockResolvedValue('dismissed');
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await userEvent.setup().press(await screen.findByRole('button', { name: '광고 보고 20P 받기' }));
  expect(startAdRewardClaim).toHaveBeenCalledWith('offer-1');
  expect(startAdRewardClaim).not.toHaveBeenCalledWith('offer-bonus');
});

test('an SDK build still picks a reward with no ad unit on either platform so the build unit is used', async () => {
  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [
    { uuid: 'offer-bonus', rewardPoints: 50, dailyLimit: 2, remainingToday: 2, adUnitIds: { android: null, ios: ' ' } },
    offer(),
  ] });
  const show = jest.fn().mockResolvedValue('dismissed');
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  renderPoints(makeSession(makeUser('user-a'), 1234, 1), 'charge');
  await userEvent.setup().press(await screen.findByRole('button', { name: '광고 보고 50P 받기' }));
  expect(startAdRewardClaim).toHaveBeenCalledWith('offer-bonus');
});

test('guardian consent denial shows the reason without showing an ad or crediting points', async () => {
  jest.mocked(startAdRewardClaim).mockRejectedValueOnce(new ApiError(403, 'GUARDIAN_CONSENT_REQUIRED'));
  const show = jest.fn();
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  const session = makeSession(makeUser('user-a'), 1234, 1);
  renderPoints(session, 'charge');
  const watch = await screen.findByRole('button', { name: '광고 보고 20P 받기' });
  // Opening the screen reconciles the current balance before the user requests a reward.
  expect(session.setPoints).toHaveBeenCalledWith(1234);
  jest.mocked(session.setPoints).mockClear();
  await userEvent.setup().press(watch);
  expect(await screen.findByText('보호자 동의가 필요해요.')).toBeOnTheScreen();
  expect(startAdRewardClaim).toHaveBeenCalledWith('offer-1');
  expect(show).not.toHaveBeenCalled();
  expect(completeAdRewardClaim).not.toHaveBeenCalled();
  expect(session.setPoints).not.toHaveBeenCalled();
});
