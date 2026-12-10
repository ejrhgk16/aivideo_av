import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { createVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import Slider from '@react-native-community/slider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlatList, Modal, PanResponder, Platform, Pressable, Share, StyleSheet, View, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent, type PanResponderGestureState } from 'react-native';
import { AppText, Button, EmptyState, Icon, LoadingState, Page } from '@/components/ui';
import { EpisodeUnlockDialog } from '@/components/EpisodeUnlockDialog';
import { ApiError, SessionChangedError } from '@/common/http/api';
import { getErrorMessage } from '@/common/http/errorMessages';
import { resolveApiImageUrl } from '@/common/media';
import { createThemedStyles, useColors } from '@/common/theme/theme';
import { radius, spacing, textSizes } from '@/common/theme/tokens';
import { getDramaContent, type DramaContent } from '@/features/drama/dramaContent';
import { resumeLabel, resumePoint } from '@/features/drama/resumePoint';
import { getHomeCollection, type HomeCollection, type HomeCollectionDrama } from '@/features/home/homeContent';
import { getPreviewPlayback } from '@/features/playback/previewPlayback';
import { createRecommendationPreviewBuffer, recommendationPreviewKey, type RecommendationPreviewEntry } from '@/features/playback/recommendationPreviewBuffer';
import { removeSavedVideo, saveVideo } from '@/features/playback/savedVideos';
import { createWatchProgressTracker, saveWatchProgress } from '@/features/playback/watchProgress';
import { useUser } from '@/features/user/UserProvider';

type CollectionStatus = 'loading' | 'loaded' | 'error';
const PAGE_SETTLE_TOLERANCE = 4;
const PAGE_TRANSITION_MS = 220;
const WHEEL_QUIET_MS = 150;
const DRAG_ACTIVATION_PX = 10;
const FAST_SWIPE_MIN_DISTANCE = 50;
const FAST_SWIPE_MIN_VELOCITY = 0.5;
const FAST_SWIPE_FRESH_MS = 100;
const WHEEL_THRESHOLD_PX = 100;
type FeedEventTarget = {
  addEventListener(name: 'wheel', listener: (event: WheelEvent) => void, options: AddEventListenerOptions): void;
  removeEventListener(name: 'wheel', listener: (event: WheelEvent) => void): void;
};
function RecommendationPreviewPlayer({
  player,
  moving,
  trackListener,
  drama,
  content,
  contentLoading,
  initialSaved,
  savedWriteState,
  savedWritePending,
  onSavedChange,
  onSaveStarted,
  onSaveFinished,
  onError,
  onOpenEpisodes,
  onShare,
  onSeekTouch,
  onEpisodeUnlocked,
}: {
  player: VideoPlayer;
  moving: boolean;
  trackListener: (subscription: { remove(): void }) => { remove(): void };
  drama: HomeCollectionDrama;
  content: DramaContent | null;
  contentLoading: boolean;
  initialSaved: boolean;
  savedWriteState: { ownerKey: string; revision: number; pending: boolean };
  savedWritePending: boolean;
  onSavedChange: (videoUuid: string, isSaved: boolean, version: number) => void;
  onSaveStarted: (writeState: { ownerKey: string; revision: number; pending: boolean }) => void;
  onSaveFinished: (writeState: { ownerKey: string; revision: number; pending: boolean }) => void;
  onError: () => void;
  onOpenEpisodes: () => void;
  onShare: () => void;
  onEpisodeUnlocked: (episodeUuid: string) => void;
  onSeekTouch: (active: boolean) => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const { user, isRestoring, sessionExpired, sessionVersion, isCurrentSession } = useUser();
  const preview = drama.previewVideos[0];
  const movingRef = useRef(moving);
  const trackListenerRef = useRef(trackListener);
  const previousPlaybackTime = useRef<number | null>(null);
  movingRef.current = moving;
  trackListenerRef.current = trackListener;
  const [isSaved, setIsSaved] = useState(initialSaved);
  const [saving, setSaving] = useState(false);
  const [savedError, setSavedError] = useState<unknown>(null);
  const mounted = useRef(true);
  const insets = useSafeAreaInsets();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setIsSaved(initialSaved); }, [initialSaved]);
  const toggleSaved = async () => {
    if (!preview || isRestoring || savedWriteState.pending) return;
    if (!user) { router.push('/auth/login'); return; }
    const version = sessionVersion;
    const nextSaved = !isSaved;
    savedWriteState.pending = true;
    savedWriteState.revision += 1;
    onSaveStarted(savedWriteState);
    setSaving(true);
    setSavedError(null);
    try {
      if (nextSaved) await saveVideo(preview.uuid, 'PREVIEW');
      else await removeSavedVideo(preview.uuid);
      if (!isCurrentSession(version)) return;
      if (mounted.current) setIsSaved(nextSaved);
      onSavedChange(preview.uuid, nextSaved, version);
    } catch (error) {
      if (!mounted.current || !isCurrentSession(version)) return;
      if (error instanceof SessionChangedError || (error instanceof ApiError && error.status === 401 && sessionExpired)) return;
      setSavedError(error);
    } finally {
      onSaveFinished(savedWriteState);
      if (mounted.current && isCurrentSession(version)) setSaving(false);
    }
  };
  const [isPlaying, setIsPlaying] = useState(player.playing);
  const [position, setPosition] = useState(player.currentTime);
  const [duration, setDuration] = useState(player.duration);
  const [playbackRate, setPlaybackRate] = useState(player.playbackRate);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [touchActive, setTouchActive] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [lockedEpisode, setLockedEpisode] = useState<DramaContent['episodes'][number] | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retainTouchControls = useRef(false);
  const onErrorRef = useRef(onError);
  const seeking = useRef(false);
  const seekTouchActive = useRef(false);
  onErrorRef.current = onError;
  useEffect(() => { previousPlaybackTime.current = null; }, [moving]);
  // 주 버튼은 홈 대표 작품과 같은 규칙(resumePoint)으로 문구와 회차를 정한다.
  const resume = content ? resumePoint(content) : null;
  const watchLabel = resumeLabel(resume, drama.freeEpisodeCount, contentLoading);
  const genres = drama.genres.map((genre) => genre.name).join(' · ') || '장르 정보 없음';
  const productionCompany = content?.productionCompany ?? null;
  const updateSeekTouch = (active: boolean) => {
    seekTouchActive.current = active;
    onSeekTouch(active || seeking.current);
  };
  const seekTouchHandlers = {
    onTouchStart: () => updateSeekTouch(true),
    onTouchEnd: () => updateSeekTouch(false),
    onTouchCancel: () => {
      seeking.current = false;
      updateSeekTouch(false);
    },
  };
  useEffect(() => () => onSeekTouch(false), []);

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);
  const beginTouch = () => {
    if (touchTimer.current) clearTimeout(touchTimer.current);
    touchTimer.current = null;
    retainTouchControls.current = controlsVisible;
    setTouchActive(true);
  };
  const finishTouch = () => {
    if (touchTimer.current) clearTimeout(touchTimer.current);
    touchTimer.current = setTimeout(() => {
      touchTimer.current = null;
      retainTouchControls.current = false;
      setTouchActive(false);
    }, 0);
  };
  useEffect(() => () => {
    if (touchTimer.current) clearTimeout(touchTimer.current);
  }, []);
  const showControls = useCallback(() => {
    clearHideTimer();
    setControlsVisible(true);
    hideTimer.current = setTimeout(() => setControlsVisible(false), 4000);
  }, [clearHideTimer]);

  useEffect(() => {
    const playing = trackListener(player.addListener('playingChange', ({ isPlaying: next }) => setIsPlaying(next)));
    const status = trackListener(player.addListener('statusChange', ({ status: next }) => {
      if (next === 'error') onErrorRef.current();
      if (next === 'readyToPlay' && Number.isFinite(player.duration) && player.duration > 0) setDuration(player.duration);
    }));
    const time = trackListener(player.addListener('timeUpdate', ({ currentTime }) => {
      if (!seeking.current && Number.isFinite(currentTime)) setPosition(currentTime);
      if (Number.isFinite(player.duration) && player.duration > 0) setDuration(player.duration);
    }));
    const source = trackListener(player.addListener('sourceLoad', ({ duration: videoDuration }) => {
      if (Number.isFinite(videoDuration) && videoDuration > 0) setDuration(videoDuration);
    }));
    const rate = trackListener(player.addListener('playbackRateChange', ({ playbackRate: next }) => setPlaybackRate(next)));
    player.timeUpdateEventInterval = 0.5;
    showControls();
    return () => {
      playing.remove();
      status.remove();
      time.remove();
      source.remove();
      rate.remove();
      clearHideTimer();
    };
  }, [clearHideTimer, player, showControls]);

  useEffect(() => {
    if (!preview || isRestoring || !user || preview.durationMs <= 0) return;
    let active = true;
    const version = sessionVersion;
    const tracker = createWatchProgressTracker(
      (input) => saveWatchProgress(preview.uuid, input),
      () => active && isCurrentSession(version),
    );
    const resetSample = () => { previousPlaybackTime.current = null; };
    resetSample();
    const time = trackListenerRef.current(player.addListener('timeUpdate', ({ currentTime }) => {
      if (!active || !isCurrentSession(version) || movingRef.current || !player.playing || player.status !== 'readyToPlay' || seeking.current || !Number.isFinite(currentTime)) {
        resetSample();
        return;
      }
      const previous = previousPlaybackTime.current;
      previousPlaybackTime.current = currentTime;
      if (previous === null || currentTime <= previous) return;
      if (currentTime - previous > Math.max(2, player.playbackRate * 2)) return;
      const positionMs = Math.min(preview.durationMs, Math.max(0, Math.floor(currentTime * 1000)));
      tracker.onProgress(positionMs, preview.durationMs);
    }));
    const playing = trackListenerRef.current(player.addListener('playingChange', resetSample));
    const status = trackListenerRef.current(player.addListener('statusChange', resetSample));
    return () => {
      active = false;
      tracker.dispose();
      time.remove();
      playing.remove();
      status.remove();
      resetSample();
    };
  }, [isCurrentSession, isRestoring, player, preview?.durationMs, preview?.uuid, sessionVersion, user?.uuid]);

  const formatTime = (seconds: number) => {
    const whole = Math.floor(Math.max(0, seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  };
  const toggleControls = () => {
    if (controlsVisible) {
      clearHideTimer();
      setControlsVisible(false);
      setSpeedMenuOpen(false);
    } else showControls();
  };
  const togglePlayback = () => {
    if (isPlaying) player.pause();
    else player.play();
    showControls();
  };
  const watchResume = () => {
    player.pause();
    if (!resume) {
      router.push({ pathname: '/drama/[id]', params: { id: drama.uuid } });
    } else if (resume.episode.pricePoints > 0 && !resume.episode.isUnlocked) {
      setLockedEpisode(resume.episode);
    } else {
      router.push({ pathname: '/episode/[id]', params: { id: resume.episode.uuid, dramaId: drama.uuid } });
    }
  };
  const close = () => {
    player.pause();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return <View style={[StyleSheet.absoluteFill, { opacity: controlsVisible && !moving ? 1 : 0 }]}
    pointerEvents={moving && !touchActive ? 'none' : 'box-none'} onTouchStart={beginTouch} onTouchEnd={finishTouch} onTouchCancel={finishTouch}>
    <LinearGradient pointerEvents="none" colors={[colors.mediaBack, 'transparent', colors.mediaBack, colors.night]} locations={[0, 0.33, 0.65, 1]} style={StyleSheet.absoluteFill} />
    <Pressable style={StyleSheet.absoluteFill} onPress={toggleControls} accessibilityLabel="재생 컨트롤 표시 또는 숨기기" />
    {(controlsVisible || (touchActive && retainTouchControls.current)) && <>
      <View style={[styles.playerTopBar, { paddingTop: insets.top + 6 }]}>
        <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="닫기" style={styles.playerIconButton}><Icon name="x" color={colors.onMedia} /></Pressable>
        <View style={styles.playerHeading} />
        <Pressable onPress={() => setSpeedMenuOpen((open) => !open)} accessibilityRole="button" accessibilityLabel="재생 속도" style={styles.playerSpeedButton}><AppText weight="semibold" style={styles.playerSpeedText}>{playbackRate}x</AppText></Pressable>
        <Pressable onPress={() => { setSpeedMenuOpen(false); setSettingsOpen(true); }} accessibilityRole="button" accessibilityLabel="더보기 설정" style={styles.playerIconButton}><Icon name="more-horizontal" color={colors.onMedia} size={24} /></Pressable>
      </View>
      {speedMenuOpen && <View style={[styles.playerSpeedMenu, { top: insets.top + 60 }]}>
        {[1, 1.25, 1.5, 2].map((rate) => <Pressable key={rate} onPress={() => { player.playbackRate = rate; setSpeedMenuOpen(false); showControls(); }} style={styles.playerSpeedOption} accessibilityRole="button" accessibilityLabel={`${rate}배속`}>
          <AppText style={[styles.playerSpeedOptionText, playbackRate === rate && styles.playerActiveSpeed]}>{rate}x</AppText>
        </Pressable>)}
      </View>}
      <View style={styles.playerSideActions}>
        <Pressable disabled={!preview || isRestoring || saving || savedWritePending || savedWriteState.pending} onPress={() => void toggleSaved()} accessibilityRole="button" accessibilityLabel="저장" accessibilityState={{ disabled: !preview || isRestoring || saving || savedWritePending || savedWriteState.pending, busy: saving || savedWritePending || savedWriteState.pending, selected: isSaved }} style={styles.playerSideAction}><Icon name="bookmark" color={isSaved ? colors.lavender : colors.onMedia} /><AppText style={[styles.playerActionLabel, isSaved && styles.playerSavedLabel]}>저장</AppText></Pressable>
        {savedError ? <AppText accessibilityRole="alert" style={styles.playerActionLabel}>{getErrorMessage(savedError)}</AppText> : null}
        <Pressable onPress={onOpenEpisodes} accessibilityRole="button" accessibilityLabel="전체 회차" style={styles.playerSideAction}><Icon name="layers" color={colors.onMedia} /><AppText style={styles.playerActionLabel}>회차</AppText></Pressable>
        <Pressable onPress={onShare} accessibilityRole="button" accessibilityLabel="작품 공유" style={styles.playerSideAction}><Icon name="share-2" color={colors.onMedia} /><AppText style={styles.playerActionLabel}>공유</AppText></Pressable>
      </View>
      <Pressable style={styles.playerPlayPause} accessibilityRole="button" accessibilityLabel={isPlaying ? '일시정지' : '재생'} onPress={togglePlayback}><Icon name={isPlaying ? 'pause' : 'play'} size={34} color={colors.onMedia} /></Pressable>
      <View style={[styles.playerBottomControls, { paddingBottom: insets.bottom + 12 }]}>
        {productionCompany ? <AppText style={styles.playerStudio}>{productionCompany}</AppText> : null}
        <Pressable onPress={() => { player.pause(); router.push({ pathname: '/drama/[id]', params: { id: drama.uuid } }); }} accessibilityRole="button" accessibilityLabel={`${drama.title} 작품 상세 보기`} style={styles.playerTitleButton}><AppText weight="bold" numberOfLines={1} style={styles.playerTitle}>{drama.title}</AppText><Icon name="chevron-right" color={colors.onMedia} size={21} /></Pressable>
        <View style={styles.playerEpisodeInfo}><View style={styles.playerMeta}><AppText weight="semibold" style={styles.previewChip}>1화 미리보기</AppText><AppText numberOfLines={1} style={styles.playerEpisodeText}>{genres}</AppText></View><AppText style={styles.playerTime}>{formatTime(position)} / {formatTime(duration)}</AppText></View>
        <Button label={watchLabel} disabled={contentLoading} icon={<Icon name="play" size={18} color={colors.onAccent} />} onPress={watchResume} style={styles.playerWatchButton} />
        <Slider {...seekTouchHandlers} style={styles.playerSlider} minimumValue={0} maximumValue={Math.max(duration, 1)} value={position} disabled={duration <= 0} minimumTrackTintColor={colors.lavender} maximumTrackTintColor={colors.mediaTrack} thumbTintColor={colors.lavender}
          onSlidingStart={() => { seeking.current = true; previousPlaybackTime.current = null; onSeekTouch(true); clearHideTimer(); }} onValueChange={setPosition} onSlidingComplete={(value) => { player.currentTime = value; seeking.current = false; previousPlaybackTime.current = null; updateSeekTouch(false); showControls(); }} />
      </View>
    </>}
    <Modal visible={settingsOpen} transparent animationType="fade" onRequestClose={() => setSettingsOpen(false)} statusBarTranslucent>
      <View style={styles.settingsBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setSettingsOpen(false)} accessibilityRole="button" accessibilityLabel="더보기 메뉴 닫기" />
        <View style={styles.settingsDialog} accessibilityRole="alert" accessibilityLabel="재생 설정">
          <View style={styles.settingsHeader}><AppText weight="bold" style={styles.settingsTitle}>재생 설정</AppText><Pressable onPress={() => setSettingsOpen(false)} accessibilityRole="button" accessibilityLabel="닫기" style={styles.settingsClose}><Icon name="x" color={colors.muted} /></Pressable></View>
          <View style={styles.settingsRow}><View style={styles.settingsCopy}><AppText weight="semibold">자막 표시</AppText><AppText style={styles.settingsNote}>자막 정보를 준비하고 있어요.</AppText></View><AppText style={styles.settingsDisabled}>준비 중</AppText></View>
          <View style={styles.settingsRow}><View style={styles.settingsCopy}><AppText weight="semibold">다음 화 자동 재생</AppText><AppText style={styles.settingsNote}>자동 재생 기능을 준비하고 있어요.</AppText></View><AppText style={styles.settingsDisabled}>준비 중</AppText></View>
          <View style={[styles.settingsRow, styles.lastSettingsRow]}><View style={styles.settingsCopy}><AppText weight="semibold">신고</AppText><AppText style={styles.settingsNote}>신고 기능을 준비하고 있어요.</AppText></View><AppText style={styles.settingsDisabled}>준비 중</AppText></View>
          <Button label="닫기" variant="secondary" onPress={() => setSettingsOpen(false)} style={styles.settingsDismiss} />
        </View>
      </View>
    </Modal>
    <EpisodeUnlockDialog
      episode={lockedEpisode}
      dramaTitle={drama.title}
      onClose={() => setLockedEpisode(null)}
      onCharge={() => { setLockedEpisode(null); router.push('/points'); }}
      onPurchased={(episode) => {
        onEpisodeUnlocked(episode.uuid);
        router.push({ pathname: '/episode/[id]', params: { id: episode.uuid, dramaId: drama.uuid } });
      }}
    />
  </View>;
}

export function RecommendationScreen({ initialId }: { initialId?: string }) {
  const styles = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [collection, setCollection] = useState<HomeCollection | null>(null);
  const [status, setStatus] = useState<CollectionStatus>('loading');
  const [collectionSessionVersion, setCollectionSessionVersion] = useState<number | null>(null);
  const [collectionOwnerUuid, setCollectionOwnerUuid] = useState<string | null>(null);
  const collectionSessionRef = useRef<number | null>(null);
  const collectionOwnerRef = useRef<string | null>(null);
  const collectionOrderRef = useRef<string[]>([]);
  const collectionActiveIdRef = useRef<string | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const { isRestoring, sessionVersion, isCurrentSession, user } = useUser();
  const [savedWriteTransition, setSavedWritePending] = useState(false);
  const writeOwnerKey = `${user?.uuid ?? 'anonymous'}:${sessionVersion}`;
  const collectionWriteState = useRef({ ownerKey: writeOwnerKey, revision: 0, pending: false });
  if (collectionWriteState.current.ownerKey !== writeOwnerKey) {
    collectionWriteState.current = { ownerKey: writeOwnerKey, revision: 0, pending: false };
  }
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeDrama, setActiveDrama] = useState<DramaContent | null>(null);
  const [activeDramaLoading, setActiveDramaLoading] = useState(false);
  const [screenFocused, setScreenFocused] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [buffer, setBuffer] = useState<ReturnType<typeof createRecommendationPreviewBuffer<VideoPlayer>> | null>(null);
  const [bufferEntries, setBufferEntries] = useState<RecommendationPreviewEntry<VideoPlayer>[]>([]);
  const [preparedPlayers, setPreparedPlayers] = useState<Map<string, VideoPlayer>>(() => new Map());
  const activeIdRef = useRef<string | null>(null);
  const dramasRef = useRef<HomeCollectionDrama[]>([]);
  const cardHeightRef = useRef(0);
  const listRef = useRef<FlatList<HomeCollectionDrama>>(null);
  const feedRef = useRef<View | null>(null);
  const actualOffsetRef = useRef(0);
  const requestedOffsetRef = useRef(0);
  const committedIndexRef = useRef(0);
  const contentHeightRef = useRef(0);
  const pendingAlignmentRef = useRef<{ height: number; generation: number; requested: boolean } | null>(null);
  const generationRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const motionRef = useRef<{ from: number; targetIndex: number; generation: number; framesDone: boolean } | null>(null);
  const gestureRef = useRef<{ startIndex: number; startOffset: number; active: boolean; handled: boolean; lastMoveAt: number | null; lastVelocityY: number } | null>(null);
  const gestureBlockedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const wheelRef = useRef({ accumulated: 0, consumed: false, quiet: true });
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelGenerationRef = useRef(0);
  const panCallbacksRef = useRef<{ shouldStart: (event: GestureResponderEvent, gesture: PanResponderGestureState) => boolean; grant: (event: GestureResponderEvent, gesture: PanResponderGestureState) => void; move: (event: GestureResponderEvent, gesture: PanResponderGestureState) => void; release: (event: GestureResponderEvent, gesture: PanResponderGestureState) => void; terminate: (event: GestureResponderEvent, gesture: PanResponderGestureState) => void }>({ shouldStart: () => false, grant: () => {}, move: () => {}, release: () => {}, terminate: () => {} });
  const wheelCallbackRef = useRef<(event: WheelEvent) => void>(() => {});
  const focusedRef = useRef(false);
  const bufferRef = useRef(buffer);
  activeIdRef.current = activeId;
  focusedRef.current = screenFocused;
  bufferRef.current = buffer;
  cardHeightRef.current = cardHeight;
  collectionSessionRef.current = collectionSessionVersion;
  collectionOwnerRef.current = collectionOwnerUuid;

  const clearWheelTimer = () => {
    wheelGenerationRef.current += 1;
    if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = null;
  };
  const stopMotion = () => {
    generationRef.current += 1;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    motionRef.current = null;
    gestureRef.current = null;
    pendingAlignmentRef.current = null;
    gestureBlockedRef.current = false;
    suppressClickRef.current = false;
    clearWheelTimer();
    wheelRef.current = { accumulated: 0, consumed: false, quiet: true };
    setScrolling(false);
  };
  const commitPage = (index: number) => {
    const latestDramas = dramasRef.current;
    const nextIndex = Math.max(0, Math.min(latestDramas.length - 1, index));
    const nextId = latestDramas[nextIndex]?.uuid ?? null;
    const previousId = activeIdRef.current;
    if (nextId && nextId !== previousId) {
      const previousDrama = latestDramas.find((drama) => drama.uuid === previousId);
      const previousPreview = previousDrama?.previewVideos[0];
      if (previousPreview) bufferRef.current?.resetToBeginning({ dramaId: previousDrama.uuid, videoId: previousPreview.uuid });
      activeIdRef.current = nextId;
      collectionActiveIdRef.current = nextId;
      committedIndexRef.current = nextIndex;
      setActiveId(nextId);
    }
    requestedOffsetRef.current = nextIndex * cardHeightRef.current;
    if (wheelRef.current.quiet) wheelRef.current = { accumulated: 0, consumed: false, quiet: true };
    motionRef.current = null;
    frameRef.current = null;
    setScrolling(false);
  };
  const finishIfArrived = () => {
    const motion = motionRef.current;
    const targetOffset = motion ? motion.targetIndex * cardHeightRef.current : 0;
    if (!motion || !motion.framesDone || Math.abs(actualOffsetRef.current - targetOffset) > PAGE_SETTLE_TOLERANCE) return;
    commitPage(motion.targetIndex);
  };
  const setRequestedOffset = (offset: number) => {
    const nextOffset = Math.max(0, offset);
    requestedOffsetRef.current = nextOffset;
    listRef.current?.scrollToOffset({ offset: nextOffset, animated: false });
  };
  const animateToPage = (target: number) => {
    if (motionRef.current || pendingAlignmentRef.current || cardHeightRef.current <= 0 || dramasRef.current.length === 0) return;
    const targetIndex = Math.max(0, Math.min(dramasRef.current.length - 1, target));
    const targetOffset = targetIndex * cardHeightRef.current;
    if (Math.abs(actualOffsetRef.current - targetOffset) <= PAGE_SETTLE_TOLERANCE
      && Math.abs(requestedOffsetRef.current - targetOffset) <= PAGE_SETTLE_TOLERANCE) {
      commitPage(targetIndex);
      return;
    }
    const motion = { from: requestedOffsetRef.current, targetIndex, generation: ++generationRef.current, framesDone: false };
    motionRef.current = motion;
    setScrolling(true);
    const startedAt = performance.now();
    const frame = (now: number) => {
      if (!focusedRef.current || motionRef.current !== motion || generationRef.current !== motion.generation) return;
      const progress = Math.min(1, Math.max(0, (now - startedAt) / PAGE_TRANSITION_MS));
      const eased = 1 - Math.pow(1 - progress, 3);
      setRequestedOffset(motion.from + (targetOffset - motion.from) * eased);
      motion.framesDone = progress === 1;
      if (motion.framesDone) {
        frameRef.current = null;
        finishIfArrived();
      } else frameRef.current = requestAnimationFrame(frame);
    };
    frameRef.current = requestAnimationFrame(frame);
  };
  const isWebInteractiveTarget = (target: EventTarget | null) => {
    if (Platform.OS !== 'web' || typeof Element === 'undefined' || !(target instanceof Element)) return false;
    return Boolean(target.closest('button, a, input, textarea, select, [role="button"], [role="slider"], [role="alert"], [data-feed-interactive]'));
  };
  const handleWheel = (event: WheelEvent) => {
    if (!focusedRef.current || Platform.OS !== 'web' || isWebInteractiveTarget(event.target)
      || Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return;
    event.preventDefault();
    if (pendingAlignmentRef.current) return;
    if (gestureRef.current?.active) return;
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? cardHeightRef.current : 1;
    const wheel = wheelRef.current;
    wheel.quiet = false;
    clearWheelTimer();
    const wheelGeneration = wheelGenerationRef.current;
    wheelTimerRef.current = setTimeout(() => {
      if (wheelGeneration !== wheelGenerationRef.current || !focusedRef.current) return;
      wheelTimerRef.current = null;
      wheel.quiet = true;
      if (!motionRef.current) wheelRef.current = { accumulated: 0, consumed: false, quiet: true };
    }, WHEEL_QUIET_MS);
    if (motionRef.current) {
      wheel.consumed = true;
      return;
    }
    if (wheel.consumed) return;
    const delta = event.deltaY * scale;
    wheel.accumulated = Math.sign(wheel.accumulated) === Math.sign(delta) ? wheel.accumulated + delta : delta;
    if (Math.abs(wheel.accumulated) < WHEEL_THRESHOLD_PX) return;
    wheel.consumed = true;
    animateToPage(committedIndexRef.current + Math.sign(wheel.accumulated));
  };
  wheelCallbackRef.current = handleWheel;
  panCallbacksRef.current = {
    shouldStart: (_event, gesture) => !motionRef.current && !pendingAlignmentRef.current && focusedRef.current
      && !gestureBlockedRef.current
      && !(wheelRef.current.consumed && !wheelRef.current.quiet)
      && Math.abs(gesture.dy) >= DRAG_ACTIVATION_PX && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    grant: () => {
      if (motionRef.current || pendingAlignmentRef.current) return;
      clearWheelTimer();
      wheelRef.current = { accumulated: 0, consumed: false, quiet: true };
      gestureRef.current = { startIndex: committedIndexRef.current, startOffset: requestedOffsetRef.current, active: true, handled: false, lastMoveAt: null, lastVelocityY: 0 };
      if (Platform.OS === 'web') suppressClickRef.current = true;
      setScrolling(true);
    },
    move: (_event, gesture) => {
      const current = gestureRef.current;
      if (!current?.active || motionRef.current || cardHeightRef.current <= 0) return;
      current.lastMoveAt = performance.now();
      current.lastVelocityY = Number.isFinite(gesture.vy) ? gesture.vy : 0;
      const minIndex = Math.max(0, current.startIndex - 1);
      const maxIndex = Math.min(dramasRef.current.length - 1, current.startIndex + 1);
      const minOffset = minIndex * cardHeightRef.current;
      const maxOffset = maxIndex * cardHeightRef.current;
      const offset = Math.max(minOffset, Math.min(maxOffset, current.startOffset - gesture.dy));
      setRequestedOffset(offset);
    },
    release: (_event, gesture) => {
      const current = gestureRef.current;
      if (!current?.active || current.handled) return;
      current.handled = true;
      current.active = false;
      const distance = Math.abs(gesture.dy);
      const moveAge = current.lastMoveAt === null ? Infinity : performance.now() - current.lastMoveAt;
      const quickSwipe = distance >= FAST_SWIPE_MIN_DISTANCE
        && moveAge >= 0 && moveAge <= FAST_SWIPE_FRESH_MS
        && Math.abs(current.lastVelocityY) >= FAST_SWIPE_MIN_VELOCITY
        && Math.sign(current.lastVelocityY) === Math.sign(gesture.dy);
      const destination = distance >= cardHeightRef.current / 2 || quickSwipe
        ? current.startIndex + (gesture.dy < 0 ? 1 : -1)
        : current.startIndex;
      animateToPage(destination);
    },
    terminate: () => {
      const current = gestureRef.current;
      if (!current?.active || current.handled) return;
      current.handled = true;
      current.active = false;
      animateToPage(current.startIndex);
    },
  };
  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponderCapture: (event: GestureResponderEvent, gesture: PanResponderGestureState) => panCallbacksRef.current.shouldStart(event, gesture),
    onMoveShouldSetPanResponder: (event: GestureResponderEvent, gesture: PanResponderGestureState) => panCallbacksRef.current.shouldStart(event, gesture),
    onPanResponderGrant: (event: GestureResponderEvent, gesture: PanResponderGestureState) => panCallbacksRef.current.grant(event, gesture),
    onPanResponderMove: (event: GestureResponderEvent, gesture: PanResponderGestureState) => panCallbacksRef.current.move(event, gesture),
    onPanResponderRelease: (event: GestureResponderEvent, gesture: PanResponderGestureState) => panCallbacksRef.current.release(event, gesture),
    onPanResponderTerminate: (event: GestureResponderEvent, gesture: PanResponderGestureState) => panCallbacksRef.current.terminate(event, gesture),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => false,
  }), []);

  useFocusEffect(useCallback(() => {
    if (cardHeightRef.current > 0) {
      const expectedContentHeight = dramasRef.current.length * cardHeightRef.current;
      if (Math.abs(contentHeightRef.current - expectedContentHeight) <= PAGE_SETTLE_TOLERANCE) {
        setRequestedOffset(committedIndexRef.current * cardHeightRef.current);
      } else {
        pendingAlignmentRef.current = {
          height: cardHeightRef.current,
          generation: generationRef.current,
          requested: false,
        };
      }
    }
    const nextBuffer = createRecommendationPreviewBuffer<VideoPlayer>(
      (dramaId, videoId) => getPreviewPlayback(dramaId, videoId),
      (url) => createVideoPlayer(url),
      () => setBufferEntries(nextBuffer.snapshot()),
    );
    setBuffer(nextBuffer);
    setScreenFocused(true);
    focusedRef.current = true;
    return () => {
      focusedRef.current = false;
      stopMotion();
      nextBuffer.invalidate();
      nextBuffer.pauseAll();
      setScreenFocused(false);
      setBuffer(null);
    };
  }, [sessionVersion, user?.uuid]));

  useEffect(() => {
    if (Platform.OS !== 'web' || !screenFocused) return;
    const feedElement = feedRef.current as unknown as HTMLElement | null;
    if (!feedElement) return;
    const clearSuppression = () => {
      if (!gestureRef.current?.active) suppressClickRef.current = false;
    };
    const suppressDraggedClick = (event: MouseEvent) => {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      if (event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    };
    feedElement.addEventListener('click', suppressDraggedClick, true);
    feedElement.addEventListener('pointerdown', clearSuppression, true);
    feedElement.addEventListener('touchstart', clearSuppression, true);
    feedElement.addEventListener('keydown', clearSuppression, true);
    return () => {
      feedElement.removeEventListener('click', suppressDraggedClick, true);
      feedElement.removeEventListener('pointerdown', clearSuppression, true);
      feedElement.removeEventListener('touchstart', clearSuppression, true);
      feedElement.removeEventListener('keydown', clearSuppression, true);
    };
  }, [screenFocused, status]);

  useEffect(() => {
    if (!buffer) {
      setBufferEntries([]);
      return;
    }
    const unsubscribe = buffer.subscribe(() => setBufferEntries(buffer.snapshot()));
    setBufferEntries(buffer.snapshot());
    return () => {
      unsubscribe();
      buffer.dispose();
    };
  }, [buffer]);

  useEffect(() => {
    buffer?.releasePending();
  }, [buffer, bufferEntries]);

  useFocusEffect(useCallback(() => {
    let active = true;
    const sameSession = collectionSessionRef.current === sessionVersion && collectionOwnerRef.current === (user?.uuid ?? null);
    if (isRestoring || !sameSession) {
      setCollection(null);
      setStatus('loading');
    }
    if (isRestoring || !sameSession) {
      setActiveId(null);
    }
    if (isRestoring) return () => { active = false; };
    const version = sessionVersion;
    const startedRevision = collectionWriteState.current.revision;
    void getHomeCollection('RECOMMENDATION_DAILY').then(
      (result) => {
        if (active && isCurrentSession(version)) {
          if (collectionWriteState.current.pending || collectionWriteState.current.revision !== startedRevision) return;
          const ordered = [...result.dramas].sort((first, second) => {
            if (first.uuid === initialId) return -1;
            if (second.uuid === initialId) return 1;
            return first.displayOrder - second.displayOrder;
          });
          setCollection(result);
          setCollectionSessionVersion(version);
          setCollectionOwnerUuid(user?.uuid ?? null);
          setActiveId((current) => ordered.some((drama) => drama.uuid === current) ? current : ordered[0]?.uuid ?? null);
          setStatus('loaded');
        }
      },
      () => { if (active && isCurrentSession(version) && !sameSession) setStatus('error'); },
    );
    return () => { active = false; };
  }, [initialId, isRestoring, sessionVersion, user?.uuid, isCurrentSession]));

  const updateSavedPreview = (videoUuid: string, isSaved: boolean, version: number) => {
    if (!isCurrentSession(version)) return;
    setCollection((current) => current === null ? current : {
      ...current,
      dramas: current.dramas.map((drama) => ({
        ...drama,
        previewVideos: drama.previewVideos.map((preview) => preview.uuid === videoUuid ? { ...preview, isSaved } : preview),
      })),
    });
    collectionWriteState.current.revision += 1;
  };
  const finishSavedPreviewWrite = (writeState: typeof collectionWriteState.current) => {
    writeState.revision += 1;
    writeState.pending = false;
    if (writeState === collectionWriteState.current) setSavedWritePending(false);
  };
  const startSavedPreviewWrite = (writeState: typeof collectionWriteState.current) => {
    if (writeState === collectionWriteState.current) setSavedWritePending(true);
  };

  const dramas = useMemo(() => [...(collection?.dramas ?? [])].sort((first, second) => {
    if (first.uuid === initialId) return -1;
    if (second.uuid === initialId) return 1;
    return first.displayOrder - second.displayOrder;
  }), [collection, initialId]);
  dramasRef.current = dramas;
  committedIndexRef.current = Math.max(0, dramas.findIndex((drama) => drama.uuid === activeId));
  useEffect(() => {
    if (!screenFocused || !collection) return;
    const nextOrder = dramas.map((drama) => drama.uuid);
    const activeChanged = activeId !== collectionActiveIdRef.current;
    const orderChanged = nextOrder.length !== collectionOrderRef.current.length
      || nextOrder.some((uuid, index) => uuid !== collectionOrderRef.current[index]);
    collectionOrderRef.current = nextOrder;
    collectionActiveIdRef.current = activeId;
    if (!orderChanged && !activeChanged) return;

    stopMotion();
    const nextIndex = dramas.findIndex((drama) => drama.uuid === activeIdRef.current);
    if (nextIndex < 0) {
      activeIdRef.current = null;
      committedIndexRef.current = 0;
      setActiveId(null);
      return;
    }
    committedIndexRef.current = nextIndex;
    const height = cardHeightRef.current;
    if (height <= 0) return;

    const pending = { height, generation: generationRef.current, requested: false };
    pendingAlignmentRef.current = pending;
    const expectedHeight = dramas.length * height;
    if (Math.abs(contentHeightRef.current - expectedHeight) > PAGE_SETTLE_TOLERANCE) return;

    const target = nextIndex * height;
    if (Math.abs(actualOffsetRef.current - target) <= PAGE_SETTLE_TOLERANCE) {
      requestedOffsetRef.current = target;
      pendingAlignmentRef.current = null;
      return;
    }
    pending.requested = true;
    setRequestedOffset(target);
  }, [collection, dramas, screenFocused]);
  const initialIndex = Math.max(0, dramas.findIndex((drama) => drama.uuid === initialId));
  const openEpisodes = (drama: HomeCollectionDrama) => router.push({
    pathname: '/drama/[id]',
    params: { id: drama.uuid, tab: 'episodes' },
  });
  const shareDrama = (drama: HomeCollectionDrama) => Share.share({
    title: drama.title,
    message: [drama.title, drama.shortDescription].filter(Boolean).join('\n'),
  });

  const previewTargets = useMemo(() => {
    const index = dramas.findIndex((drama) => drama.uuid === activeId);
    if (index < 0) return [];
    return dramas.slice(Math.max(0, index - 1), index + 2).flatMap((drama) => {
      const preview = drama.previewVideos[0];
      return preview ? [{ dramaId: drama.uuid, videoId: preview.uuid }] : [];
    });
  }, [activeId, dramas]);

  useEffect(() => {
    if (screenFocused) buffer?.retain(previewTargets);
  }, [buffer, previewTargets, screenFocused]);

  useEffect(() => {
    const retainedPlayers = new Map(bufferEntries.flatMap((entry) => entry.player
      ? [[recommendationPreviewKey(entry.target), entry.player] as const]
      : []));
    setPreparedPlayers((previous) => {
      const next = new Map([...previous].filter(([key, player]) => retainedPlayers.get(key) === player));
      let changed = next.size !== previous.size;
      for (const entry of bufferEntries) {
        if (entry.player?.status === 'readyToPlay') {
          const key = recommendationPreviewKey(entry.target);
          if (next.get(key) !== entry.player) {
            next.set(key, entry.player);
            changed = true;
          }
        }
      }
      return changed ? next : previous;
    });
    const subscriptions = bufferEntries.flatMap((entry) => entry.player ? [
      buffer?.trackSubscription(entry.target, entry.player, entry.player.addListener('statusChange', ({ status }) => {
        const key = recommendationPreviewKey(entry.target);
        if (status === 'readyToPlay') {
          setPreparedPlayers((players) => players.get(key) === entry.player ? players : new Map(players).set(key, entry.player!));
        } else if (status === 'error') {
          buffer?.setUnavailable(entry.target, entry.player!);
        }
      })),
    ] : []);
    return () => { for (const subscription of subscriptions) subscription?.remove(); };
  }, [buffer, bufferEntries]);

  useEffect(() => {
    if (!activeId) {
      setActiveDrama(null);
      setActiveDramaLoading(false);
      return;
    }
    let current = true;
    setActiveDrama(null);
    setActiveDramaLoading(true);
    void getDramaContent(activeId).then(
      (drama) => { if (current) { setActiveDrama(drama); setActiveDramaLoading(false); } },
      () => { if (current) { setActiveDrama(null); setActiveDramaLoading(false); } },
    );
    return () => { current = false; };
  }, [activeId]);
  // 다른 화면(회차 재생·작품 상세)에서 회차를 연 뒤 돌아오면 같은 작품의 잠금·시청 상태를 조용히 다시 읽는다.
  useFocusEffect(useCallback(() => {
    const dramaId = activeIdRef.current;
    if (!dramaId || isRestoring) return;
    let current = true;
    const version = sessionVersion;
    void getDramaContent(dramaId).then(
      (drama) => { if (current && isCurrentSession(version) && activeIdRef.current === dramaId) setActiveDrama(drama); },
      () => undefined,
    );
    return () => { current = false; };
  }, [isRestoring, sessionVersion, isCurrentSession]));
  const markEpisodeUnlocked = (dramaId: string, episodeUuid: string) => setActiveDrama((current) => current?.uuid === dramaId
    ? { ...current, episodes: current.episodes.map((episode) => episode.uuid === episodeUuid ? { ...episode, isUnlocked: true } : episode) }
    : current);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    actualOffsetRef.current = event.nativeEvent.contentOffset.y;
    const pending = pendingAlignmentRef.current;
    if (pending) {
      const targetOffset = committedIndexRef.current * pending.height;
      if (pending.requested && pending.generation === generationRef.current
        && Math.abs(actualOffsetRef.current - targetOffset) <= PAGE_SETTLE_TOLERANCE) {
        pendingAlignmentRef.current = null;
      }
      return;
    }
    finishIfArrived();
  };
  const handleContentSizeChange = (_width: number, contentHeight: number) => {
    contentHeightRef.current = contentHeight;
    const pending = pendingAlignmentRef.current;
    if (!pending || !focusedRef.current || pending.generation !== generationRef.current || pending.requested) return;
    const expectedContentHeight = dramasRef.current.length * pending.height;
    if (Math.abs(contentHeight - expectedContentHeight) > PAGE_SETTLE_TOLERANCE) return;
    const targetOffset = committedIndexRef.current * pending.height;
    if (Math.abs(actualOffsetRef.current - targetOffset) <= PAGE_SETTLE_TOLERANCE) {
      requestedOffsetRef.current = targetOffset;
      pendingAlignmentRef.current = null;
      return;
    }
    pending.requested = true;
    setRequestedOffset(targetOffset);
  };
  useEffect(() => {
    if (!screenFocused || Platform.OS !== 'web' || !feedRef.current) return;
    const node = feedRef.current as unknown as FeedEventTarget;
    const listener = (event: WheelEvent) => wheelCallbackRef.current(event);
    node.addEventListener?.('wheel', listener, { passive: false });
    return () => node.removeEventListener?.('wheel', listener);
  }, [screenFocused, status, dramas.length, cardHeight]);

  const activeDramaForPreview = dramas.find((drama) => drama.uuid === activeId);
  const activePreviewDramaId = activeDramaForPreview?.uuid;
  const activePreviewVideoId = activeDramaForPreview?.previewVideos[0]?.uuid;
  const activePreviewTarget = useMemo(() => activePreviewDramaId && activePreviewVideoId
    ? { dramaId: activePreviewDramaId, videoId: activePreviewVideoId }
    : null, [activePreviewDramaId, activePreviewVideoId]);
  const activeEntry = activePreviewTarget ? buffer?.get(activePreviewTarget) : undefined;
  const activePlayer = activeEntry?.kind === 'ready' ? activeEntry.player : undefined;
  const cardState = useMemo(() => ({
    screenFocused,
    scrolling,
    activeId,
    activeEntry,
    activePlayer,
    activeDrama,
    activeDramaLoading,
    buffer,
    bufferEntries,
    preparedPlayers,
  }), [screenFocused, scrolling, activeId, activeEntry, activePlayer, activeDrama, activeDramaLoading, buffer, bufferEntries, preparedPlayers]);

  useEffect(() => {
    if (!buffer || !activePreviewTarget || !activePlayer || !screenFocused) return;
    const manager = buffer;
    const entry = activeEntry;
    const player = activePlayer;
    let live = true;
    let started = false;
    const startWhenReady = (status: VideoPlayer['status']) => {
      if (!live || started || !focusedRef.current) return;
      if (activeIdRef.current !== activePreviewTarget.dramaId || bufferRef.current !== manager) return;
      if (manager.get(activePreviewTarget) !== entry || entry?.player !== player || status !== 'readyToPlay') return;
      started = true;
      player.play();
    };
    const handleError = () => {
      if (!live || !focusedRef.current || activeIdRef.current !== activePreviewTarget.dramaId || bufferRef.current !== manager) return;
      if (manager.get(activePreviewTarget) === entry) manager.setUnavailable(activePreviewTarget, player);
    };
    if (player.status === 'error') {
      handleError();
      return;
    }
    const status = manager.trackSubscription(activePreviewTarget, player, player.addListener('statusChange', ({ status: next }) => {
      if (next === 'error') handleError();
      else startWhenReady(next);
    }));
    startWhenReady(player.status);
    return () => {
      live = false;
      status.remove();
    };
  }, [activeEntry, activePlayer, activePreviewTarget, buffer, screenFocused]);

  return <Page scroll={false} contentStyle={styles.pageContent}>
    {status === 'loading' ? <LoadingState />
      : status === 'error' ? <EmptyState title="추천 작품을 불러오지 못했어요" description="잠시 후 다시 확인해 주세요." />
        : dramas.length === 0 ? <EmptyState title="오늘의 추천 작품이 없어요" description="새로운 작품을 준비하고 있어요." />
          : <View
            ref={feedRef}
            style={styles.feed}
            {...panResponder.panHandlers}
            onLayout={(event) => {
              const nextHeight = event.nativeEvent.layout.height;
              const previousHeight = cardHeightRef.current;
              if (nextHeight <= 0 || nextHeight === previousHeight) return;
              if (previousHeight > 0) {
                stopMotion();
                pendingAlignmentRef.current = {
                  height: nextHeight,
                  generation: generationRef.current,
                  requested: false,
                };
              } else {
                actualOffsetRef.current = committedIndexRef.current * nextHeight;
                requestedOffsetRef.current = actualOffsetRef.current;
              }
              cardHeightRef.current = nextHeight;
              setCardHeight(nextHeight);
            }}
          >
            {cardHeight > 0 ? <FlatList
              ref={listRef}
              data={dramas}
              keyExtractor={(drama) => drama.uuid}
              initialScrollIndex={initialIndex}
              getItemLayout={(_, index) => ({ length: cardHeight, offset: cardHeight * index, index })}
              scrollEnabled={false}
              showsVerticalScrollIndicator={false}
              extraData={cardState}
              onContentSizeChange={handleContentSizeChange}
              onScroll={handleScroll}
              scrollEventThrottle={16}
              renderItem={({ item: drama, index }) => {
                const posterUrl = resolveApiImageUrl(drama.imageUrls.poster);
                const preview = drama.previewVideos[0];
                const previewTarget = preview ? { dramaId: drama.uuid, videoId: preview.uuid } : null;
                const entry = previewTarget ? buffer?.get(previewTarget) : undefined;
                const key = previewTarget ? recommendationPreviewKey(previewTarget) : '';
                const player = entry?.kind === 'ready' ? entry.player : undefined;
                const mountVideo = screenFocused && Boolean(player);
                const showVideo = mountVideo && preparedPlayers.get(key) === player;
                const mountControls = showVideo && activeId === drama.uuid && activePlayer === player;
                const showPoster = !screenFocused || !preview || entry?.kind === 'unavailable';
                return <View style={[styles.card, { height: cardHeight }, showVideo && styles.cardPreview]}>
                  {mountVideo && player ? <VideoView
                    key={key}
                    player={player}
                    nativeControls={false}
                    contentFit="contain"
                    surfaceType="textureView"
                    pointerEvents="none"
                    style={[StyleSheet.absoluteFill, styles.playerVideo, { opacity: showVideo ? 1 : 0 }]}
                  /> : null}
                  {showPoster && (posterUrl
                    ? <Image source={{ uri: posterUrl }} accessibilityLabel={`${drama.title} 표지`} contentFit="cover" style={StyleSheet.absoluteFill} />
                    : <View style={[StyleSheet.absoluteFill, styles.placeholder]} />)}
                  {mountControls && activeDramaForPreview && activePreviewTarget && <RecommendationPreviewPlayer
                    key={`controls:${user?.uuid ?? 'anonymous'}:${sessionVersion}:${recommendationPreviewKey(activePreviewTarget)}`}
                    player={activePlayer!}
                    moving={scrolling}
                    trackListener={(subscription) => buffer!.trackSubscription(activePreviewTarget, activePlayer!, subscription)}
                    drama={drama}
                    content={activeDrama}
                    contentLoading={activeDramaLoading}
                    initialSaved={collectionSessionVersion === sessionVersion && collectionOwnerUuid === (user?.uuid ?? null) ? drama.previewVideos[0]?.isSaved ?? false : false}
                    savedWriteState={collectionWriteState.current}
                    savedWritePending={savedWriteTransition && collectionWriteState.current.pending}
                    onSavedChange={updateSavedPreview}
                    onSaveStarted={startSavedPreviewWrite}
                    onSaveFinished={finishSavedPreviewWrite}
                    onError={() => {
                      if (focusedRef.current && activeIdRef.current === drama.uuid && bufferRef.current === buffer) {
                        buffer?.setUnavailable(activePreviewTarget, activePlayer!);
                      }
                    }}
                    onOpenEpisodes={() => openEpisodes(drama)}
                    onShare={() => { void shareDrama(drama); }}
                    onSeekTouch={(active) => { gestureBlockedRef.current = active; }}
                    onEpisodeUnlocked={(episodeUuid) => markEpisodeUnlocked(drama.uuid, episodeUuid)}
                  />}
                  {/* 빼꼼 머리: 작품 순서와 안내 한 줄은 재생 컨트롤을 숨겨도 늘 보인다. */}
                  <View pointerEvents="none" style={[styles.feedHead, { top: insets.top + 54 }]}>
                    <View style={styles.feedHeadRow}>
                      <AppText weight="bold" style={styles.feedName}>빼꼼</AppText>
                      <AppText accessibilityLabel={`${dramas.length}편 중 ${index + 1}번째`} style={styles.feedCounter}>{index + 1} / {dramas.length}</AppText>
                    </View>
                    <AppText style={styles.feedHint}>작품마다 1화를 무료로 미리 봐요</AppText>
                  </View>
                </View>;
              }}
            /> : <View style={styles.feedPlaceholder} />}
          </View>}
  </Page>;
}

const useStyles = createThemedStyles((colors) => ({
  pageContent: { flex: 1, maxWidth: '100%', alignSelf: 'stretch', padding: 0, paddingBottom: 0, gap: 0 },
  feed: { flex: 1, overflow: 'hidden', backgroundColor: colors.background },
  feedPlaceholder: { flex: 1, backgroundColor: colors.background },
  card: { width: '100%', maxWidth: 500, alignSelf: 'center', overflow: 'hidden', justifyContent: 'space-between', backgroundColor: colors.night },
  cardPreview: { backgroundColor: 'transparent' },
  placeholder: { backgroundColor: colors.night },
  playerVideo: { width: '100%', height: '100%' },
  playerTopBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 18, backgroundColor: colors.mediaScrim },
  playerIconButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  playerHeading: { flex: 1 },
  playerSpeedButton: { minWidth: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  playerSpeedText: { color: colors.onMedia, fontSize: 13 },
  playerSpeedMenu: { position: 'absolute', right: 67, zIndex: 5, backgroundColor: colors.night, borderRadius: 12, padding: 5 },
  playerSpeedOption: { minWidth: 68, minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  playerSpeedOptionText: { color: colors.onMedia, fontSize: 13 },
  playerActiveSpeed: { color: colors.lavender },
  playerSideActions: { position: 'absolute', right: 12, bottom: 224, alignItems: 'center', gap: 15 },
  playerSideAction: { minWidth: 50, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 4 },
  playerActionLabel: { color: colors.onMedia, fontSize: 10, lineHeight: 14 },
  playerSavedLabel: { color: colors.lavender },
  playerPlayPause: { position: 'absolute', top: '43%', alignSelf: 'center', width: 68, height: 68, borderRadius: 34, backgroundColor: colors.mediaScrim, alignItems: 'center', justifyContent: 'center' },
  playerBottomControls: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 20, paddingTop: 25, backgroundColor: colors.mediaScrim },
  playerStudio: { color: colors.onMediaMuted, fontSize: 12, lineHeight: 18 },
  playerTitleButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 7 },
  playerTitle: { flex: 1, color: colors.onMedia, fontSize: 21, lineHeight: 28 },
  playerEpisodeInfo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.xs },
  playerMeta: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  previewChip: { paddingHorizontal: spacing.xs, borderRadius: radius.xs, overflow: 'hidden', backgroundColor: colors.lavender, color: colors.onLavender, ...textSizes.badge11 },
  playerEpisodeText: { flexShrink: 1, color: colors.onMedia, ...textSizes.caption12 },
  playerTime: { color: colors.onMedia, fontSize: 12, fontVariant: ['tabular-nums'] },
  playerWatchButton: { marginTop: spacing.xs },
  feedHead: { position: 'absolute', left: spacing.md, right: spacing.md, alignItems: 'flex-start', gap: spacing.xxs },
  feedHeadRow: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  feedName: { color: colors.onMedia, textShadowColor: colors.mediaShadow, textShadowRadius: 4, ...textSizes.body18 },
  feedCounter: { paddingHorizontal: spacing.xs, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.mediaBack, color: colors.onMedia, fontVariant: ['tabular-nums'], ...textSizes.caption12 },
  feedHint: { paddingHorizontal: spacing.xs, paddingVertical: spacing.xxs, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.mediaBack, color: colors.onMedia, ...textSizes.caption12 },
  playerSlider: { width: '100%', height: 34, marginTop: 2 },
  settingsBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22, backgroundColor: colors.backdrop },
  settingsDialog: { width: '100%', maxWidth: 420, padding: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 20, borderCurve: 'continuous' },
  settingsHeader: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  settingsTitle: { fontSize: 20, lineHeight: 28 },
  settingsClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  settingsRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  lastSettingsRow: { borderBottomWidth: 0 },
  settingsCopy: { flex: 1, gap: 3 },
  settingsNote: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  settingsDisabled: { color: colors.muted, fontSize: 11 },
  settingsDismiss: { marginTop: 10 },
}));
