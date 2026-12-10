import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { AppText, Button, EmptyState, Icon, LoadingState, Page, Peeka } from '@/components/ui';
import { createThemedStyles, useColors } from '@/common/theme/theme';
import { radius, spacing, textSizes } from '@/common/theme/tokens';
import { getErrorMessage } from '@/common/http/errorMessages';
import { getPointHistory, type PointHistoryItem, type PointTransactionType } from '@/features/economy/pointHistory';
import { getPointBalance } from '@/features/economy/adRewards';
import { adRewardBusyLabel, useAdReward } from '@/features/economy/useAdReward';
import { useUser } from '@/features/user/UserProvider';
import { usePaidAccess } from '@/features/user/paidAccess';
import { PaidAccessNotice } from '@/components/PaidAccessNotice';

type PointsTab = 'charge' | 'history';

type HistoryState = {
  owner: string;
  version: number;
  items: PointHistoryItem[];
  page: number;
  hasNext: boolean;
  status: 'loading' | 'loaded' | 'error';
  error: unknown;
  nextLoading: boolean;
  nextError: unknown;
};

const transactionLabels: Record<PointTransactionType, string> = {
  PURCHASE: '포인트 충전',
  AD_REWARD: '광고 보상',
  EPISODE_UNLOCK: '회차 구매',
  ADMIN_ADJUSTMENT: '관리자 조정',
  REFUND: '환불',
};

const transactionIcons: Record<PointTransactionType, 'credit-card' | 'gift' | 'unlock' | 'settings' | 'rotate-ccw'> = {
  PURCHASE: 'credit-card',
  AD_REWARD: 'gift',
  EPISODE_UNLOCK: 'unlock',
  ADMIN_ADJUSTMENT: 'settings',
  REFUND: 'rotate-ccw',
};

const pointHistoryDateFormatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatHistoryTime(value: string): string {
  const parts = Object.fromEntries(pointHistoryDateFormatter.formatToParts(new Date(value))
    .map((part) => [part.type, part.value]));
  return `${parts.year}.${parts.month}.${parts.day} ${parts.hour}:${parts.minute}`;
}

function formatPointChange(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toLocaleString('ko-KR')}P`;
}

export function PointsScreen() {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { points, user, isRestoring, sessionVersion, isCurrentSession, setPoints } = useUser();
  const [selectedTab, setSelectedTab] = useState<PointsTab | null>(null);
  useEffect(() => setSelectedTab(null), [params.tab]);
  const tab = selectedTab ?? (params.tab === 'history' ? 'history' : 'charge');
  const active = tab === 'history';
  const owner = user?.uuid ?? null;

  const [history, setHistory] = useState<HistoryState | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const current = useRef({ owner, version: sessionVersion, active, isRestoring, isCurrentSession });
  current.current = { owner, version: sessionVersion, active, isRestoring, isCurrentSession };

  const [focused, setFocused] = useState(false);
  // 오늘 받을 수 있는 포인트는 두 탭 모두 맨 위에 보이므로 탭과 상관없이 보상 행을 읽는다.
  const viewingRewards = focused && user !== null && !isRestoring;
  const access = usePaidAccess(viewingRewards);
  const ad = useAdReward(viewingRewards && access.status === 'allowed', access.handleError);

  const loadPage = useCallback(async (
    page: number,
    replace: boolean,
    requestGeneration: number,
    version: number,
    userUuid: string,
  ) => {
    if (inFlight.current) return;
    const isCurrentRequest = () => generation.current === requestGeneration
      && current.current.isCurrentSession(version)
      && current.current.owner === userUuid
      && current.current.version === version
      && current.current.active
      && !current.current.isRestoring;
    if (!isCurrentRequest()) return;

    inFlight.current = true;
    if (replace) {
      setHistory({ owner: userUuid, version, items: [], page: 0, hasNext: false,
        status: 'loading', error: null, nextLoading: false, nextError: null });
    } else {
      setHistory((value) => value && { ...value, nextLoading: true, nextError: null });
    }

    try {
      const result = await getPointHistory(page);
      if (!isCurrentRequest()) return;
      setHistory((value) => {
        const items = replace ? [] : [...(value?.items ?? [])];
        const seen = new Set(items.map((item) => item.uuid));
        for (const item of result.items) {
          if (!seen.has(item.uuid)) {
            seen.add(item.uuid);
            items.push(item);
          }
        }
        return { owner: userUuid, version, items, page: result.page, hasNext: result.hasNext,
          status: 'loaded', error: null, nextLoading: false, nextError: null };
      });
    } catch (error) {
      if (!isCurrentRequest()) return;
      setHistory((value) => value && (replace
        ? { ...value, status: 'error', error }
        : { ...value, nextError: error }));
    } finally {
      if (isCurrentRequest()) {
        inFlight.current = false;
        setHistory((value) => value && { ...value, nextLoading: false });
      }
    }
  }, []);

  useFocusEffect(useCallback(() => {
    const requestGeneration = ++generation.current;
    inFlight.current = false;
    setHistory(null);
    if (active && user?.uuid && !isRestoring) {
      void loadPage(1, true, requestGeneration, sessionVersion, user.uuid);
    }
    return () => { generation.current += 1; inFlight.current = false; };
  }, [active, user?.uuid, isRestoring, sessionVersion, loadPage]));

  // The balance can change elsewhere (purchases, SSV rewards granted after the ad closed); refresh it on focus.
  useFocusEffect(useCallback(() => {
    setFocused(true);
    let current = true;
    if (user?.uuid && !isRestoring) {
      const version = sessionVersion;
      getPointBalance().then(
        (result) => { if (current && isCurrentSession(version)) setPoints(result.availablePoints); },
        () => undefined,
      );
    }
    return () => { current = false; setFocused(false); };
  }, [user?.uuid, isRestoring, sessionVersion, isCurrentSession, setPoints]));

  const visibleHistory = active && user?.uuid && history?.owner === user.uuid && history.version === sessionVersion
    ? history : null;
  const retryFirstPage = () => {
    if (active && user?.uuid && !isRestoring) {
      void loadPage(1, true, generation.current, sessionVersion, user.uuid);
    }
  };
  const loadNextPage = () => {
    if (!user?.uuid || visibleHistory?.status !== 'loaded' || !visibleHistory.hasNext || visibleHistory.nextLoading) return;
    void loadPage(visibleHistory.page + 1, false, generation.current, sessionVersion, user.uuid);
  };

  const renderHistoryItem = useCallback(({ item }: { item: PointHistoryItem }) => (
    <View style={styles.historyRow}>
      <View style={styles.historyIcon}>
        <Icon name={transactionIcons[item.transactionType]} size={18} color={colors.muted} />
      </View>
      <View style={styles.historyCopy}>
        <AppText weight="semibold" numberOfLines={1}>{transactionLabels[item.transactionType]}</AppText>
        <AppText style={styles.historyMeta}>{formatHistoryTime(item.createdAt)}</AppText>
        {item.episode ? <AppText style={styles.historyDetail} numberOfLines={1}>
          {item.episode.dramaTitle} · {item.episode.episodeNumber}화
        </AppText> : null}
        <AppText style={styles.historyMeta}>{`거래 후 잔액 ${item.balanceAfter.toLocaleString('ko-KR')}P`}</AppText>
      </View>
      <AppText weight="semibold" style={styles.historyAmount}>
        {formatPointChange(item.amount)}
      </AppText>
    </View>
  ), [colors, styles]);

  const historyEmpty = isRestoring
    ? <LoadingState />
    : !user?.uuid
      ? <EmptyState title="로그인이 필요해요" description="포인트 이용 내역을 보려면 로그인해 주세요."
          action="로그인" onAction={() => router.push('/auth/login')} />
      : !visibleHistory || visibleHistory.status === 'loading'
        ? <LoadingState />
        : visibleHistory.status === 'error'
          ? <EmptyState title="이용 내역을 불러오지 못했어요" description={getErrorMessage(visibleHistory.error)}
              action="다시 시도" onAction={retryFirstPage} />
          : <EmptyState title="포인트 이용 내역이 없어요" description="포인트가 추가되거나 사용되면 이곳에 표시돼요." />;

  const goBack = () => router.canGoBack() ? router.back() : router.replace('/account');
  const amount = points === null ? '—' : points.toLocaleString('ko-KR');
  const pointsDescription = points === null ? '로그인 후 포인트를 확인할 수 있어요' : null;
  const offer = ad.offer;
  const rewardTitle = offer ? `광고 보고 ${offer.rewardPoints.toLocaleString('ko-KR')}P 받기` : '광고 보고 포인트 받기';
  const adBusy = ad.phase !== 'idle';
  const simulatedAdOpen = ad.simulated && ad.phase === 'watching';
  const adSeconds = ad.simulatedSeconds - ad.secondsLeft;
  // 칸 수는 서버의 하루 광고 한도, 채운 칸은 오늘 이미 받은 횟수다.
  const usedToday = offer ? offer.dailyLimit - offer.remainingToday : 0;
  const todayPoints = offer ? `${(offer.remainingToday * offer.rewardPoints).toLocaleString('ko-KR')}P` : '';

  const rewardCard = !user ? <Button label="로그인하고 광고 보상 받기" variant="secondary" disabled={isRestoring}
      onPress={() => router.push('/auth/login')} />
    : !ad.available ? null
      : ad.status === 'loading' ? <LoadingState compact />
        : ad.status === 'error' ? <EmptyState title="광고 보상을 불러오지 못했어요" description="잠시 후 다시 시도해 주세요." />
          : !offer ? <AppText style={styles.notice}>지금은 받을 수 있는 광고 보상이 없어요.</AppText>
            : <Pressable accessibilityRole="button" accessibilityLabel={rewardTitle}
                accessibilityState={{ disabled: isRestoring || !ad.canWatch || adBusy, busy: adBusy }}
                disabled={isRestoring || !ad.canWatch || adBusy}
                onPress={() => void ad.watch()} style={[styles.rewardCard, !ad.canWatch && styles.rewardCardDone]}>
                <View style={styles.giftIcon}><Icon name="gift" size={22} color={ad.canWatch ? colors.text : colors.muted} /></View>
                <View style={styles.rewardCopy}>
                  <AppText weight="semibold" style={!ad.canWatch ? styles.rewardTitleDone : undefined}>{rewardTitle}</AppText>
                  <AppText style={styles.rewardMeta}>{adRewardBusyLabel(ad) ?? (ad.canWatch
                    ? `오늘 ${offer.remainingToday}번 남음`
                    : `오늘 ${offer.dailyLimit}번 모두 받았어요 · 내일 다시 받을 수 있어요`)}</AppText>
                </View>
                {ad.canWatch && !adBusy ? <Icon name="chevron-right" size={18} color={colors.muted} /> : null}
              </Pressable>;

  const historyHeader = <AppText weight="semibold" style={styles.historySectionTitle}>이용 내역</AppText>;

  return <Page scroll={tab === 'charge'} contentStyle={[styles.page, !active && styles.chargePage]}>
    <Pressable accessibilityRole="button" accessibilityLabel="뒤로 가기" onPress={goBack} style={styles.backButton}>
      <Icon name="chevron-left" size={20} />
      <AppText weight="semibold" style={styles.backLabel}>뒤로 가기</AppText>
    </Pressable>
    <AppText weight="bold" accessibilityRole="header" style={styles.headingTitle}>포인트</AppText>
    {offer && access.status === 'allowed' ? <View style={styles.today} accessible accessibilityRole="progressbar"
      accessibilityLabel={`오늘 받을 수 있는 포인트 ${todayPoints}`}
      accessibilityValue={{ min: 0, max: offer.dailyLimit, now: usedToday }}>
      <View style={styles.todayHead}>
        <AppText weight="semibold" style={styles.todayTitle}>오늘 받을 수 있는 포인트</AppText>
        <AppText weight="bold" style={styles.todayTitle}>{todayPoints}</AppText>
      </View>
      <View style={styles.segments}>
        {Array.from({ length: offer.dailyLimit }, (_, index) => <View key={index}
          testID={index < usedToday ? 'today-segment-filled' : 'today-segment'}
          style={[styles.segment, index < usedToday && styles.segmentFilled]} />)}
      </View>
    </View> : null}
    <View style={styles.balanceArea}>
      <AppText style={styles.balanceLabel}>사용 가능한 포인트</AppText>
      <AppText weight="bold" style={styles.balance}>{amount}<AppText weight="bold" style={styles.balanceP}>P</AppText></AppText>
      {pointsDescription ? <AppText style={styles.balanceDescription}>{pointsDescription}</AppText> : null}
    </View>
    <View style={styles.tabs} accessibilityRole="tablist">
      {(['charge', 'history'] as const).map((item) => {
        const selected = tab === item;
        return <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected }}
          style={[styles.tab, selected && styles.activeTab]} onPress={() => setSelectedTab(item)}>
          <AppText weight={selected ? 'semibold' : 'medium'} style={[styles.tabLabel, selected && styles.activeLabel]}>
            {item === 'charge' ? '충전하기' : '이용 내역'}
          </AppText>
        </Pressable>;
      })}
    </View>
    {tab === 'charge' ? <View style={styles.chargeContent}>
      {user && access.status !== 'allowed' ? <PaidAccessNotice access={access} /> : rewardCard}
      {ad.error ? <AppText accessibilityRole="alert" style={styles.error}>{getErrorMessage(ad.error)}</AppText> : null}
      <View style={styles.footerNote}><Icon name="check-circle" size={16} color={colors.muted} />
        <AppText style={styles.footerText}>한 번 연 회차는 다시 볼 때 무료예요.</AppText></View>
    </View> : <FlatList
      data={visibleHistory?.items ?? []}
      keyExtractor={(item) => item.uuid}
      renderItem={renderHistoryItem}
      ListHeaderComponent={historyHeader}
      ListEmptyComponent={historyEmpty}
      ListFooterComponent={visibleHistory?.status === 'loaded'
        ? visibleHistory.nextLoading
          ? <LoadingState compact />
          : visibleHistory.nextError
            ? <View style={styles.historyFooter}>
                <AppText>{getErrorMessage(visibleHistory.nextError)}</AppText>
                <Button label="다시 시도" onPress={loadNextPage} variant="secondary" />
              </View>
            : visibleHistory.hasNext
              ? <Button label="더 보기" onPress={loadNextPage} variant="secondary" />
              : null
        : null}
      style={styles.historyList}
      contentContainerStyle={styles.historyListContent}
    />}
    <Modal visible={simulatedAdOpen} transparent animationType="fade" onRequestClose={ad.cancel}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard} accessibilityRole="alert" accessibilityLabel={rewardTitle}>
          <AppText weight="semibold" style={styles.trial}>개발용 광고 화면</AppText>
          <Peeka slot="loadingEgg" size={88} />
          <AppText weight="bold" accessibilityRole="header" style={styles.modalTitle}>{rewardTitle}</AppText>
          <AppText style={styles.modalDescription} accessibilityLiveRegion="polite">
            {'광고가 끝나면 포인트를 받아요. '}
            <AppText weight="bold" style={styles.modalCountdown}>{`${ad.secondsLeft}초 남음`}</AppText>
          </AppText>
          <View style={styles.adTrack} accessible accessibilityRole="progressbar" accessibilityLabel="광고 진행"
            accessibilityValue={{ min: 0, max: ad.simulatedSeconds, now: adSeconds }}>
            <View style={[styles.adFill, { width: `${ad.simulatedSeconds ? (adSeconds / ad.simulatedSeconds) * 100 : 0}%` }]} />
          </View>
          <Button label="닫기" variant="ghost" onPress={ad.cancel} style={styles.modalCancel} />
          <AppText style={styles.modalFineprint}>개발 빌드에서만 보이는 광고 대신 화면이에요. 끝나기 전에 닫으면 포인트를 받지 않아요.</AppText>
        </View>
      </View>
    </Modal>
  </Page>;
}

const useStyles = createThemedStyles((colors) => ({
  page: { paddingTop: spacing.md, paddingBottom: spacing.xl, gap: spacing.lg, width: '100%', maxWidth: 780, alignSelf: 'center' },
  chargePage: { paddingHorizontal: spacing.md },
  backButton: { alignSelf: 'flex-start', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, marginBottom: -spacing.sm },
  backLabel: { ...textSizes.label14 },
  headingTitle: { color: colors.text, ...textSizes.heading24 },
  balanceArea: { alignItems: 'flex-start', gap: spacing.xxs },
  balanceLabel: { color: colors.muted, ...textSizes.label14 },
  balance: { color: colors.text, ...textSizes.heading32 },
  balanceP: { color: colors.text, ...textSizes.body18 },
  balanceDescription: { color: colors.muted, ...textSizes.caption12 },
  tabs: { flexDirection: 'row', gap: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: { minHeight: 46, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  activeTab: { borderBottomColor: colors.text },
  tabLabel: { ...textSizes.label14, color: colors.muted },
  activeLabel: { color: colors.text },
  today: { gap: spacing.xs },
  todayHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  todayTitle: { color: colors.text, ...textSizes.label14 },
  segments: { flexDirection: 'row', gap: spacing.xxs },
  segment: { flex: 1, height: 6, borderRadius: radius.pill, backgroundColor: colors.border },
  segmentFilled: { backgroundColor: colors.text },
  chargeContent: { gap: spacing.sm },
  rewardCard: { minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, padding: spacing.sm },
  rewardCardDone: { backgroundColor: 'transparent', borderColor: colors.border },
  giftIcon: { width: 48, height: 48, borderRadius: radius.pill, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  rewardCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  rewardTitleDone: { color: colors.muted },
  rewardMeta: { color: colors.muted, ...textSizes.caption12 },
  error: { color: colors.danger, ...textSizes.caption12, textAlign: 'center' },
  notice: { color: colors.muted, ...textSizes.caption12, textAlign: 'center' },
  footerNote: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  footerText: { color: colors.muted, ...textSizes.caption12 },
  historyList: { flex: 1, minHeight: 120 },
  historyListContent: { gap: 0, paddingBottom: spacing.lg, flexGrow: 1 },
  historySectionTitle: { color: colors.text, ...textSizes.body18, marginBottom: spacing.xs },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, paddingVertical: spacing.sm },
  historyIcon: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  historyCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  historyDetail: { color: colors.muted, ...textSizes.caption12 },
  historyAmount: { color: colors.text, ...textSizes.body16, flexShrink: 0 },
  historyMeta: { color: colors.muted, ...textSizes.badge11 },
  historyFooter: { alignItems: 'center', gap: spacing.xs, padding: spacing.sm },
  modalBackdrop: { flex: 1, padding: spacing.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop },
  modalCard: { width: '100%', maxWidth: 400, alignItems: 'center', gap: spacing.sm, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: spacing.lg },
  trial: { color: colors.muted, ...textSizes.badge11 },
  modalTitle: { color: colors.text, ...textSizes.heading24, textAlign: 'center' },
  modalDescription: { color: colors.muted, ...textSizes.label14, textAlign: 'center' },
  modalCountdown: { color: colors.text, ...textSizes.label14 },
  adTrack: { alignSelf: 'stretch', height: 3, borderRadius: radius.pill, backgroundColor: colors.border, overflow: 'hidden' },
  adFill: { height: 3, backgroundColor: colors.accent },
  modalCancel: { alignSelf: 'stretch' },
  modalFineprint: { color: colors.muted, ...textSizes.caption12, textAlign: 'center' },
}));
