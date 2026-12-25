import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { Animated, Modal, Platform, StyleSheet } from 'react-native';
import { palettes, typography } from '@/common/theme/tokens';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ApiError } from '@/common/http/api';
import { getErrorMessage } from '@/common/http/errorMessages';
import type { DramaContent } from '@/features/drama/dramaContent';
import type { EpisodePurchaseResponse } from '@/features/economy/economyResponses';
import { purchaseEpisode } from '@/features/economy/episodePurchase';
import { completeAdRewardClaim, getAdRewardOffers, getPointBalance, startAdRewardClaim } from '@/features/economy/adRewards';
import { getAdRewardPlayer } from '@/features/economy/adRewardPlayer';
import { useUser } from '@/features/user/UserProvider';
import { usePaidAccess } from '@/features/user/paidAccess';
import { getPaidProfile } from '@/features/user/guardianConsent';
import { EpisodeUnlockDialog } from '@/components/EpisodeUnlockDialog';

jest.mock('@/features/economy/episodePurchase', () => ({ purchaseEpisode: jest.fn() }));
jest.mock('@/features/economy/adRewards', () => ({
  getAdRewardOffers: jest.fn(), getPointBalance: jest.fn(), startAdRewardClaim: jest.fn(), completeAdRewardClaim: jest.fn(),
}));
jest.mock('@/features/economy/adRewardPlayer', () => ({ getAdRewardPlayer: jest.fn() }));
jest.mock('@/common/http/errorMessages', () => ({ getErrorMessage: jest.fn(() => '요청에 실패했어요.') }));
jest.mock('@/features/user/UserProvider', () => ({ useUser: jest.fn() }));
jest.mock('@/features/user/paidAccess', () => ({ usePaidAccess: jest.fn() }));
jest.mock('@/features/user/guardianConsent', () => ({ getPaidProfile: jest.fn(), requestGuardianConsent: jest.fn() }));

type Episode = DramaContent['episodes'][number];
type Session = ReturnType<typeof useUser>;
type AnimationCallback = (result: { finished: boolean }) => void;

const episode: Episode = {
  uuid: 'episode-9', episodeNumber: 9, title: '9화', synopsis: null,
  durationMs: 60_000, videoUuid: 'video-9', isSaved: false,
  pricePoints: 50, isUnlocked: false, image: null, watchProgress: null,
};

const animations: AnimationCallback[] = [];
let session: Session;

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    user: { uuid: 'user-1', displayName: null, accountType: 'MEMBER' },
    points: 120,
    accessToken: 'token-1',
    isRestoring: false,
    restoreError: null,
    sessionExpired: false,
    sessionVersion: 0,
    subtitlesEnabled: true,
    preferredSubtitleLanguage: 'ko',
    autoplayNext: false,
    setUser: jest.fn(),
    setPoints: jest.fn(),
    login: jest.fn(), socialLogin: jest.fn(),
    logout: jest.fn(),
    dismissSessionExpired: jest.fn(),
    isCurrentSession: (version) => version === 0,
    setSubtitlesEnabled: jest.fn(),
    setPreferredSubtitleLanguage: jest.fn(),
    setAutoplayNext: jest.fn(),
    ...overrides,
  };
}

const mockedPurchase = jest.mocked(purchaseEpisode);
const mockedUseUser = jest.mocked(useUser);
const mockedGetErrorMessage = jest.mocked(getErrorMessage);

function modal() {
  // Modal callbacks are native boundaries; this type query is only used to fire those callbacks.
  return screen.UNSAFE_getByType(Modal);
}

function finishAnimation(finished = true) {
  const callback = animations.shift();
  if (!callback) throw new Error('Expected an Animated.timing callback');
  act(() => callback({ finished }));
}

function renderDialog(props: Partial<React.ComponentProps<typeof EpisodeUnlockDialog>> = {}) {
  const callbacks = {
    onClose: jest.fn(),
    onCharge: jest.fn(),
    onPurchased: jest.fn(),
  };
  const view = render(
    <EpisodeUnlockDialog episode={episode} dramaTitle="작품 A" {...callbacks} {...props} />,
  );
  return { ...view, ...callbacks };
}

function setPlatform(value: 'ios' | 'android' | 'web') {
  const original = Object.getOwnPropertyDescriptor(Platform, 'OS');
  Object.defineProperty(Platform, 'OS', { configurable: true, value });
  return () => {
    if (original) Object.defineProperty(Platform, 'OS', original);
  };
}

beforeEach(() => {
  animations.length = 0;
  session = makeSession();
  mockedUseUser.mockReturnValue(session);
  jest.mocked(usePaidAccess).mockReturnValue({
    status: 'allowed', guardianStatus: 'NONE', errorMessage: null, requesting: false,
    retry: jest.fn(), requestConsent: jest.fn(), handleError: jest.fn(() => false),
  });
  mockedPurchase.mockReset();
  mockedPurchase.mockResolvedValue({
    episodeUuid: episode.uuid,
    entitlementUuid: 'entitlement-9',
    chargedPoints: 50,
    availablePoints: 70,
  });
  mockedGetErrorMessage.mockReturnValue('요청에 실패했어요.');
  // Builds without an ad player (production web) fall back to the points screen.
  jest.mocked(getAdRewardPlayer).mockReturnValue(null);
  jest.mocked(getPointBalance).mockResolvedValue({ availablePoints: 30 });
  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [{ uuid: 'offer-1', rewardPoints: 20, dailyLimit: 5, remainingToday: 3 }] });
  jest.spyOn(Animated, 'timing').mockImplementation((_value, _config) => ({
    start: (callback?: AnimationCallback) => { if (callback) animations.push(callback); },
    stop: jest.fn(),
  } as unknown as Animated.CompositeAnimation));
});

test('dismiss keeps the selected episode visible until fade and native dismissal finish without purchasing', () => {
  const restorePlatform = setPlatform('ios');
  try {
    const dialog = renderDialog();
    const nativeModal = modal();
    fireEvent(nativeModal, 'show');
    finishAnimation();
    fireEvent.press(screen.getByRole('button', { name: '닫기' }));
    fireEvent(nativeModal, 'requestClose');
    dialog.rerender(
      <EpisodeUnlockDialog episode={null} dramaTitle="작품 A" onClose={dialog.onClose}
        onCharge={dialog.onCharge} onPurchased={dialog.onPurchased} />,
    );

    expect(screen.getByText('9화 열기')).toBeOnTheScreen();
    expect(screen.getByText('50P')).toBeOnTheScreen();
    expect(screen.getByText('120P')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '50P로 9화 열기' })).toBeDisabled();
    expect(dialog.onClose).not.toHaveBeenCalled();
    expect(mockedPurchase).not.toHaveBeenCalled();

    fireEvent(nativeModal, 'dismiss');
    expect(dialog.onClose).not.toHaveBeenCalled();
    finishAnimation();
    expect(dialog.onClose).not.toHaveBeenCalled();
    fireEvent(nativeModal, 'dismiss');
    fireEvent(nativeModal, 'dismiss');
    expect(dialog.onClose).toHaveBeenCalledTimes(1);
    expect(dialog.onPurchased).not.toHaveBeenCalled();
  } finally {
    restorePlatform();
  }
});

test('purchase updates points once but waits for fade and iOS dismissal before onPurchased', async () => {
  const restorePlatform = setPlatform('ios');
  try {
    const dialog = renderDialog();
    const nativeModal = modal();
    fireEvent(nativeModal, 'show');
    finishAnimation();
    const purchaseButton = screen.getByRole('button', { name: '50P로 9화 열기' });
    fireEvent.press(purchaseButton);
    fireEvent.press(purchaseButton);
    expect(mockedPurchase).toHaveBeenCalledTimes(1);

    await act(async () => { await Promise.resolve(); });
    expect(session.setPoints).toHaveBeenCalledWith(70);
    expect(dialog.onPurchased).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '여는 중…' })).toBeDisabled();
    expect(screen.getByText('열 때 50P 사용')).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('button', { name: '닫기' }));
    fireEvent(nativeModal, 'requestClose');
    expect(getPointBalance).not.toHaveBeenCalled();
    fireEvent(nativeModal, 'dismiss');
    expect(dialog.onPurchased).not.toHaveBeenCalled();
    finishAnimation();
    expect(dialog.onPurchased).not.toHaveBeenCalled();
    fireEvent(nativeModal, 'dismiss');
    fireEvent(nativeModal, 'dismiss');
    expect(dialog.onClose).toHaveBeenCalledTimes(1);
    expect(dialog.onPurchased).toHaveBeenCalledTimes(1);
    expect(dialog.onPurchased).toHaveBeenCalledWith(episode);
  } finally {
    restorePlatform();
  }
});

test('purchase error stays during dismissal and a later episode opens with fresh state', async () => {
  const restorePlatform = setPlatform('ios');
  try {
    mockedPurchase.mockRejectedValueOnce(new Error('offline'));
    const dialog = renderDialog();
    const nativeModal = modal();
    fireEvent(nativeModal, 'show');
    finishAnimation();
    fireEvent.press(screen.getByRole('button', { name: '50P로 9화 열기' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('요청에 실패했어요.')).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('button', { name: '닫기' }));
    dialog.rerender(
      <EpisodeUnlockDialog episode={null} dramaTitle="작품 A" onClose={dialog.onClose}
        onCharge={dialog.onCharge} onPurchased={dialog.onPurchased} />,
    );
    expect(screen.getByText('요청에 실패했어요.')).toBeOnTheScreen();
    finishAnimation();
    fireEvent(nativeModal, 'dismiss');

    const nextEpisode = { ...episode, uuid: 'episode-10', episodeNumber: 10, pricePoints: 130 };
    dialog.rerender(
      <EpisodeUnlockDialog episode={nextEpisode} dramaTitle="작품 A" onClose={dialog.onClose}
        onCharge={dialog.onCharge} onPurchased={dialog.onPurchased} />,
    );
    expect(screen.getByText('10화 열기')).toBeOnTheScreen();
    expect(screen.queryByText('요청에 실패했어요.')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '포인트 확인하기' })).toBeOnTheScreen();
    expect(dialog.onPurchased).not.toHaveBeenCalled();
  } finally {
    restorePlatform();
  }
});

test('guardian consent denial leaves the episode locked and explains why the purchase failed', async () => {
  useProfileAccess();
  jest.mocked(getPaidProfile).mockResolvedValue({
    uuid: 'user-1', onboardingRequired: false, guardianConsent: { underAge: false, status: 'NONE', required: false },
  });
  mockedPurchase.mockRejectedValueOnce(new ApiError(403, 'GUARDIAN_CONSENT_REQUIRED'));
  const dialog = renderDialog();
  await userEvent.setup().press(await screen.findByRole('button', { name: '50P로 9화 열기' }));
  expect(await screen.findByText('보호자 동의가 필요해요.')).toBeOnTheScreen();
  expect(mockedPurchase).toHaveBeenCalledWith(episode.uuid);
  expect(screen.getByText('120P')).toBeOnTheScreen();
  expect(session.setPoints).not.toHaveBeenCalled();
  expect(dialog.onPurchased).not.toHaveBeenCalled();
  expect(dialog.onClose).not.toHaveBeenCalled();
});

test('Android completes charge after hidden commit and an interrupted fade does not dismiss', () => {
  const restorePlatform = setPlatform('android');
  try {
    const dialog = renderDialog({ episode: { ...episode, pricePoints: 200 } });
    const nativeModal = modal();
    fireEvent(nativeModal, 'show');
    finishAnimation();
    fireEvent.press(screen.getByRole('button', { name: '포인트 확인하기' }));
    fireEvent.press(screen.getByRole('button', { name: '닫기' }));
    fireEvent(nativeModal, 'requestClose');
    expect(getPointBalance).not.toHaveBeenCalled();
    expect(dialog.onCharge).not.toHaveBeenCalled();
    finishAnimation();
    expect(dialog.onClose).toHaveBeenCalledTimes(1);
    expect(dialog.onCharge).toHaveBeenCalledTimes(1);
    expect(nativeModal.props.onDismiss).toBeUndefined();

    const interrupted = renderDialog();
    const interruptedModal = interrupted.UNSAFE_getByType(Modal);
    fireEvent(interruptedModal, 'show');
    finishAnimation();
    fireEvent.press(interrupted.getByRole('button', { name: '닫기' }));
    finishAnimation(false);
    expect(interrupted.onClose).not.toHaveBeenCalled();
    expect(interrupted.onCharge).not.toHaveBeenCalled();
  } finally {
    restorePlatform();
  }
});

test('anonymous users are offered login and do not call the purchase API', () => {
  const restorePlatform = setPlatform('web');
  try {
    session = makeSession({ user: null, points: null });
    mockedUseUser.mockReturnValue(session);
    const dialog = renderDialog();
    const nativeModal = modal();
    expect(screen.getByText('로그인 후 회차를 열 수 있어요.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: '로그인하기' }));
    finishAnimation();
    fireEvent(nativeModal, 'dismiss');
    expect(dialog.onCharge).toHaveBeenCalledTimes(1);
    expect(mockedPurchase).not.toHaveBeenCalled();
  } finally {
    restorePlatform();
  }
});

function useProfileAccess() {
  jest.mocked(usePaidAccess).mockImplementation(
    jest.requireActual<typeof import('@/features/user/paidAccess')>('@/features/user/paidAccess').usePaidAccess,
  );
}

test('session restoration does not start an eligibility check or offer a login action', () => {
  useProfileAccess();
  session = makeSession({ user: null, points: null, isRestoring: true });
  mockedUseUser.mockReturnValue(session);
  renderDialog();
  expect(screen.getByRole('button', { name: '로그인 확인 중…' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '로그인하기' })).toBeNull();
  expect(getPaidProfile).not.toHaveBeenCalled();
  expect(getAdRewardOffers).not.toHaveBeenCalled();
});

test.each([120, 10])('pending consent hides the purchase and ad actions before a request (balance %i)', async (points) => {
  useProfileAccess();
  session = makeSession({ points });
  mockedUseUser.mockReturnValue(session);
  jest.mocked(getPaidProfile).mockResolvedValue({
    uuid: 'user-1', onboardingRequired: false, guardianConsent: { underAge: true, status: 'PENDING', required: true },
  });
  const show = jest.fn();
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  renderDialog();
  expect(await screen.findByText('보호자 동의를 기다리고 있어요.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '동의 상태 확인' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /50P로|광고 보고/ })).toBeNull();
  expect(mockedPurchase).not.toHaveBeenCalled();
  expect(getAdRewardOffers).not.toHaveBeenCalled();
  expect(startAdRewardClaim).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
});

test('an onboarding rejection from purchase offers onboarding after the modal dismisses', async () => {
  useProfileAccess();
  jest.mocked(getPaidProfile).mockResolvedValue({
    uuid: 'user-1', onboardingRequired: false, guardianConsent: { underAge: false, status: 'NONE', required: false },
  });
  mockedPurchase.mockRejectedValueOnce(new ApiError(403, 'ONBOARDING_REQUIRED'));
  const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
  const dialog = renderDialog();
  const nativeModal = modal();
  await userEvent.setup().press(await screen.findByRole('button', { name: '50P로 9화 열기' }));
  const proceed = await screen.findByRole('button', { name: '첫 이용 설정하기' });
  expect(session.setPoints).not.toHaveBeenCalled();
  expect(dialog.onPurchased).not.toHaveBeenCalled();
  await userEvent.setup().press(proceed);
  expect(push).not.toHaveBeenCalled();
  finishAnimation();
  if (Platform.OS !== 'android') fireEvent(nativeModal, 'dismiss');
  expect(dialog.onClose).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith('/auth/onboarding');
});

test('an ad claim denied after the initial check switches the purchase dialog to the consent action', async () => {
  useProfileAccess();
  session = makeSession({ points: 10 });
  mockedUseUser.mockReturnValue(session);
  jest.mocked(getPaidProfile).mockResolvedValue({
    uuid: 'user-1', onboardingRequired: false, guardianConsent: { underAge: false, status: 'NONE', required: false },
  });
  const show = jest.fn();
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  jest.mocked(startAdRewardClaim).mockRejectedValueOnce(new ApiError(403, 'GUARDIAN_CONSENT_REQUIRED'));
  renderDialog();
  await userEvent.setup().press(await screen.findByRole('button', { name: '광고 보고 20P 받기' }));
  expect(await screen.findByRole('button', { name: '보호자 동의 요청하기' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '광고 보고 20P 받기' })).toBeNull();
  expect(show).not.toHaveBeenCalled();
  expect(completeAdRewardClaim).not.toHaveBeenCalled();
});

test.each([
  { ...episode, pricePoints: 0 },
  { ...episode, isUnlocked: true },
])('opens an available episode without a profile check or a purchase', async (available) => {
  useProfileAccess();
  const dialog = renderDialog({ episode: available });
  const nativeModal = modal();
  await userEvent.setup().press(screen.getByRole('button', { name: '9화 보기' }));
  finishAnimation();
  if (Platform.OS !== 'android') fireEvent(nativeModal, 'dismiss');
  expect(getPaidProfile).not.toHaveBeenCalled();
  expect(mockedPurchase).not.toHaveBeenCalled();
  expect(dialog.onPurchased).toHaveBeenCalledWith(available);
});

test('session change ignores an old purchase and permits a purchase in the new session', async () => {
  const restorePlatform = setPlatform('web');
  try {
    let resolvePurchase!: (value: EpisodePurchaseResponse) => void;
    mockedPurchase.mockReturnValueOnce(new Promise((resolve) => { resolvePurchase = resolve; }));
    const dialog = renderDialog();
    fireEvent.press(screen.getByRole('button', { name: '50P로 9화 열기' }));
    session = makeSession({ sessionVersion: 1, isCurrentSession: (version) => version === 1 });
    mockedUseUser.mockReturnValue(session);
    dialog.rerender(
      <EpisodeUnlockDialog episode={episode} dramaTitle="작품 A" onClose={dialog.onClose}
        onCharge={dialog.onCharge} onPurchased={dialog.onPurchased} />,
    );
    await act(async () => {
      resolvePurchase({ episodeUuid: episode.uuid, entitlementUuid: 'entitlement-9', chargedPoints: 50, availablePoints: 70 });
      await Promise.resolve();
    });
    expect(session.setPoints).not.toHaveBeenCalled();
    expect(dialog.onPurchased).not.toHaveBeenCalled();

    mockedPurchase.mockResolvedValueOnce({
      episodeUuid: episode.uuid,
      entitlementUuid: 'entitlement-9',
      chargedPoints: 50,
      availablePoints: 80,
    });
    fireEvent.press(screen.getByRole('button', { name: '50P로 9화 열기' }));
    await act(async () => { await Promise.resolve(); });
    expect(session.setPoints).toHaveBeenCalledWith(80);
  } finally {
    restorePlatform();
  }
});

test('session change during purchase dismissal animation cancels navigation', async () => {
  const restorePlatform = setPlatform('web');
  try {
    const dialog = renderDialog();
    const nativeModal = modal();
    fireEvent.press(screen.getByRole('button', { name: '50P로 9화 열기' }));
    await act(async () => { await Promise.resolve(); });
    session = makeSession({ sessionVersion: 1, isCurrentSession: (version) => version === 1 });
    mockedUseUser.mockReturnValue(session);
    dialog.rerender(
      <EpisodeUnlockDialog episode={episode} dramaTitle="작품 A" onClose={dialog.onClose}
        onCharge={dialog.onCharge} onPurchased={dialog.onPurchased} />,
    );
    finishAnimation();
    fireEvent(nativeModal, 'dismiss');
    expect(dialog.onPurchased).not.toHaveBeenCalled();
    expect(dialog.onCharge).not.toHaveBeenCalled();
  } finally {
    restorePlatform();
  }
});

test('401 handled by session expiration is not shown as a purchase error', async () => {
  const restorePlatform = setPlatform('web');
  try {
    let rejectPurchase!: (error: Error) => void;
    mockedPurchase.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectPurchase = reject; }));
    const dialog = renderDialog();
    fireEvent.press(screen.getByRole('button', { name: '50P로 9화 열기' }));
    session = makeSession({ sessionExpired: true });
    mockedUseUser.mockReturnValue(session);
    dialog.rerender(
      <EpisodeUnlockDialog episode={episode} dramaTitle="작품 A" onClose={dialog.onClose}
        onCharge={dialog.onCharge} onPurchased={dialog.onPurchased} />,
    );
    await act(async () => { rejectPurchase(new ApiError(401, 'AUTH_INVALID_TOKEN')); await Promise.resolve(); });
    expect(screen.queryByText('요청에 실패했어요.')).not.toBeOnTheScreen();
    expect(dialog.onPurchased).not.toHaveBeenCalled();
  } finally {
    restorePlatform();
  }
});

function mascot() {
  // 마스코트는 장식이라 접근성 트리에서 숨긴다. 어떤 그림 파일인지는 Image의 source로만 확인할 수 있다.
  return JSON.stringify(screen.UNSAFE_getByType(Image).props.source);
}

test('enough points show the hatched chick, the balance after opening and one "{price}P로 N화 열기" button', () => {
  renderDialog({ episode: { ...episode, title: '마지막 인사' } });
  expect(screen.getByRole('header', { name: '9화 열기' })).toBeOnTheScreen();
  expect(screen.getByText('작품 A · 마지막 인사')).toBeOnTheScreen();
  expect(screen.getByText('사용 후 잔액')).toBeOnTheScreen();
  expect(screen.getByText('70P')).toBeOnTheScreen();
  expect(screen.getByText('한 번 연 회차는 다시 볼 때 무료예요.')).toBeOnTheScreen();
  expect(mascot()).toContain('loading.webp');
  expect(screen.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['닫기', '50P로 9화 열기']);
});

test('short points without an ad player show the egg, the missing amount and send the user to the points screen', () => {
  session = makeSession({ points: 30 });
  mockedUseUser.mockReturnValue(session);
  renderDialog();
  expect(mascot()).toContain('locked.webp');
  const shortage = screen.getByText('포인트가 20P 모자라요.');
  // 모자란 금액은 빨강이 아닌 기본 글자색 굵은 글씨다.
  expect(StyleSheet.flatten(shortage.props.style)).toMatchObject({ color: palettes.light.text, fontFamily: typography.bold });
  // 광고 보상 행이 없으면 안내 칸에는 서버 값이 있는 회차 가격만 적는다.
  expect(screen.getByText('열 때 50P 사용')).toBeOnTheScreen();
  expect(screen.queryByText('사용 후 잔액')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '포인트 확인하기' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /충전/ })).not.toBeOnTheScreen();
  expect(getAdRewardOffers).not.toHaveBeenCalled();
});

test('short points make "watch an ad" the primary action with the reward from the API and apply the new balance', async () => {
  jest.useFakeTimers();
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'simulated', seconds: 5 });
  jest.mocked(startAdRewardClaim).mockResolvedValue({
    claimUuid: 'claim-1', offerUuid: 'offer-1', rewardPoints: 20, expiresAt: '2026-12-03T00:30:00.000Z',
    ssv: { userId: 'hash', customData: 'claim-1' },
  });
  jest.mocked(completeAdRewardClaim).mockResolvedValue({ claimUuid: 'claim-1', status: 'COMPLETED', rewardPoints: 20, availablePoints: 50 });
  session = makeSession({ points: 30 });
  mockedUseUser.mockReturnValue(session);
  const dialog = renderDialog();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('포인트가 20P 모자라요.')).toBeOnTheScreen();
  expect(screen.getByText('광고 1번에 20P · 열 때 50P 사용 · 오늘 3번 남음')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: '광고 보고 20P 받기' }));
  await act(async () => { await Promise.resolve(); });
  expect(startAdRewardClaim).toHaveBeenCalledWith('offer-1');
  expect(screen.getByRole('button', { name: '광고 5초 남음' })).toBeDisabled();
  for (let second = 0; second < 5; second += 1) act(() => { jest.advanceTimersByTime(1000); });
  await act(async () => { await Promise.resolve(); });
  expect(completeAdRewardClaim).toHaveBeenCalledWith('claim-1');
  expect(session.setPoints).toHaveBeenCalledWith(50);
  expect(mockedPurchase).not.toHaveBeenCalled();
  expect(dialog.onCharge).not.toHaveBeenCalled();
});

test('closing the simulated ad early grants nothing and a used-up daily limit falls back to the points screen', async () => {
  jest.useFakeTimers();
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'simulated', seconds: 5 });
  jest.mocked(startAdRewardClaim).mockResolvedValue({
    claimUuid: 'claim-1', offerUuid: 'offer-1', rewardPoints: 20, expiresAt: '2026-12-03T00:30:00.000Z',
    ssv: { userId: 'hash', customData: 'claim-1' },
  });
  session = makeSession({ points: 30 });
  mockedUseUser.mockReturnValue(session);
  const dialog = renderDialog();
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(screen.getByRole('button', { name: '광고 보고 20P 받기' }));
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  for (let second = 0; second < 5; second += 1) act(() => { jest.advanceTimersByTime(1000); });
  await act(async () => { await Promise.resolve(); });
  expect(completeAdRewardClaim).not.toHaveBeenCalled();
  expect(getPointBalance).toHaveBeenCalledTimes(1);
  const nativeModal = modal();
  finishAnimation();
  if (Platform.OS !== 'android') fireEvent(nativeModal, 'dismiss');
  expect(dialog.onClose).toHaveBeenCalledTimes(1);
  dialog.unmount();

  jest.mocked(getAdRewardOffers).mockResolvedValue({ offers: [{ uuid: 'offer-1', rewardPoints: 20, dailyLimit: 5, remainingToday: 0 }] });
  renderDialog();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('광고 1번에 20P · 열 때 50P 사용 · 오늘 0번 남음')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '포인트 확인하기' })).toBeOnTheScreen();
});

test('two taps in one render start one claim, and dismissing a pending claim prevents a late ad', async () => {
  let resolveClaim!: (claim: Awaited<ReturnType<typeof startAdRewardClaim>>) => void;
  jest.mocked(startAdRewardClaim).mockReturnValueOnce(new Promise((resolve) => { resolveClaim = resolve; }));
  const show = jest.fn();
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show });
  session = makeSession({ points: 30 });
  mockedUseUser.mockReturnValue(session);
  const dialog = renderDialog();
  const button = await screen.findByRole('button', { name: '광고 보고 20P 받기' });
  act(() => { fireEvent.press(button); fireEvent.press(button); });
  expect(startAdRewardClaim).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '닫기' })).toBeEnabled();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  await act(async () => {
    resolveClaim({ claimUuid: 'claim', offerUuid: 'offer-1', rewardPoints: 20, expiresAt: '', ssv: { userId: 'u', customData: 'claim' } });
  });
  expect(getPointBalance).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalled();
  expect(completeAdRewardClaim).not.toHaveBeenCalled();
  expect(dialog.onPurchased).not.toHaveBeenCalled();
});

test('dismissing an in-flight purchase refreshes after settlement and never opens the episode', async () => {
  let settle!: (result: EpisodePurchaseResponse) => void;
  mockedPurchase.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
  jest.mocked(getPointBalance).mockResolvedValue({ availablePoints: 75 });
  const dialog = renderDialog();
  fireEvent.press(screen.getByRole('button', { name: '50P로 9화 열기' }));
  expect(screen.getByRole('button', { name: '닫기' })).toBeEnabled();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  const nativeModal = modal();
  finishAnimation();
  if (Platform.OS !== 'android') fireEvent(nativeModal, 'dismiss');
  expect(dialog.onClose).toHaveBeenCalledTimes(1);
  expect(getPointBalance).not.toHaveBeenCalled();
  await act(async () => { settle({ episodeUuid: episode.uuid, entitlementUuid: 'entitlement', chargedPoints: 50, availablePoints: 70 }); });
  expect(getPointBalance).toHaveBeenCalledTimes(1);
  expect(session.setPoints).toHaveBeenCalledWith(75);
  expect(session.setPoints).not.toHaveBeenCalledWith(70);
  expect(dialog.onPurchased).not.toHaveBeenCalled();
});

test('dismissing verification ignores its late response and refreshes the authoritative balance', async () => {
  let verify!: (claim: Awaited<ReturnType<typeof completeAdRewardClaim>>) => void;
  jest.mocked(startAdRewardClaim).mockResolvedValueOnce({
    claimUuid: 'claim', offerUuid: 'offer-1', rewardPoints: 20, expiresAt: '', ssv: { userId: 'u', customData: 'claim' },
  });
  jest.mocked(completeAdRewardClaim).mockReturnValueOnce(new Promise((resolve) => { verify = resolve; }));
  jest.mocked(getAdRewardPlayer).mockReturnValue({ kind: 'sdk', show: jest.fn().mockResolvedValue('earned') });
  jest.mocked(getPointBalance).mockResolvedValueOnce({ availablePoints: 55 });
  session = makeSession({ points: 30 });
  mockedUseUser.mockReturnValue(session);
  const dialog = renderDialog();
  fireEvent.press(await screen.findByRole('button', { name: '광고 보고 20P 받기' }));
  expect(await screen.findByRole('button', { name: '포인트 받는 중…' })).toBeDisabled();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  const nativeModal = modal();
  finishAnimation();
  if (Platform.OS !== 'android') fireEvent(nativeModal, 'dismiss');
  expect(dialog.onClose).toHaveBeenCalledTimes(1);
  await act(async () => { verify({ claimUuid: 'claim', status: 'COMPLETED', rewardPoints: 20, availablePoints: 50 }); });
  expect(session.setPoints).toHaveBeenCalledTimes(1);
  expect(session.setPoints).toHaveBeenCalledWith(55);
  expect(mockedPurchase).not.toHaveBeenCalled();
});

test('a dismissed dialog does not apply a balance response to a different session', async () => {
  let currentVersion = 0;
  let balance!: (value: { availablePoints: number }) => void;
  jest.mocked(getPointBalance).mockReturnValueOnce(new Promise((resolve) => { balance = resolve; }));
  session = makeSession({ isCurrentSession: (version) => currentVersion === version });
  mockedUseUser.mockReturnValue(session);
  renderDialog();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  await act(async () => { await Promise.resolve(); });
  expect(getPointBalance).toHaveBeenCalledTimes(1);
  currentVersion += 1;
  await act(async () => { balance({ availablePoints: 99 }); });
  expect(session.setPoints).not.toHaveBeenCalled();
});

test('keyboard presses within 0.8s of opening are ignored while touch presses are accepted at once', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
  try {
    renderDialog();
    const open = screen.getByRole('button', { name: '50P로 9화 열기' });
    now.mockReturnValue(1_799);
    fireEvent.press(open, { type: 'keyup' });
    fireEvent.press(open, { type: 'click', detail: 0 });
    expect(mockedPurchase).not.toHaveBeenCalled();

    now.mockReturnValue(1_800);
    fireEvent.press(open, { type: 'keyup' });
    expect(mockedPurchase).toHaveBeenCalledTimes(1);
    await act(async () => { await Promise.resolve(); });
  } finally {
    now.mockRestore();
  }

  mockedPurchase.mockClear();
  renderDialog();
  fireEvent.press(screen.getAllByRole('button', { name: '50P로 9화 열기' }).at(-1)!, { type: 'click', detail: 1 });
  expect(mockedPurchase).toHaveBeenCalledTimes(1);
  await act(async () => { await Promise.resolve(); });
});
