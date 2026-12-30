import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, Share, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { VideoView, useVideoPlayer } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import Slider from '@react-native-community/slider';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, Button, EmptyState, Icon, LoadingState, Page } from '@/components/ui';
import { EpisodeUnlockDialog } from '@/components/EpisodeUnlockDialog';
import { ApiError, SessionChangedError } from '@/common/http/api';
import { createThemedStyles, useColors } from '@/common/theme/theme';
import { radius, spacing, textSizes } from '@/common/theme/tokens';
import { getErrorMessage } from '@/common/http/errorMessages';
import { getDramaContent, type DramaContent } from '@/features/drama/dramaContent';
import { getEpisodePlayback, type EpisodePlayback } from '@/features/playback/episodePlayback';
import { createWatchProgressTracker, saveWatchProgress } from '@/features/playback/watchProgress';
import { useUser } from '@/features/user/UserProvider';
import { usePaidAccess } from '@/features/user/paidAccess';
import { PaidAccessNotice } from '@/components/PaidAccessNotice';
import { removeSavedVideo, saveVideo } from '@/features/playback/savedVideos';
import { useEpisodeSubtitles } from '@/features/playback/useEpisodeSubtitles';
import { adRewardBusyLabel, useAdReward } from '@/features/economy/useAdReward';
import { analyticsQueue } from '@/features/analytics/analyticsQueue';
import { createPlaybackAnalyticsTracker } from '@/features/analytics/playbackAnalytics';

type LoadState = 'loading' | 'loaded' | 'not-found' | 'error';
type Props = { id: string; dramaId?: string };

/**
 * useVideoPlayer의 useReleasingSharedObject cleanup이 useFocusEffect보다 먼저 실행돼
 * 언마운트 시 이미 해제된 네이티브 플레이어에 pause()를 호출하면 크래시가 난다.
 */
function safePause(player: { pause: () => void }) {
  try {
    player.pause();
  } catch {
    // 이미 해제된 SharedObject는 정리 완료 상태이므로 무시한다.
  }
}

export function PlaybackScreenEpisode({ id, dramaId }: Props) {
  const router = useRouter();
  const { isRestoring, sessionVersion, isCurrentSession, sessionExpired, user } = useUser();
  const [playback, setPlayback] = useState<EpisodePlayback | null>(null);
  const [playbackOwner, setPlaybackOwner] = useState<{ uuid: string | null; version: number } | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [error, setError] = useState<unknown>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (isRestoring) {
      setPlayback(null);
      setError(null);
      setLoadState('loading');
      return;
    }
    let active = true;
    const version = sessionVersion;
    setPlayback(null);
    setError(null);
    setLoadState('loading');
    getEpisodePlayback(id).then((result) => {
      if (!active || !isCurrentSession(version)) return;
      setPlayback(result);
      setPlaybackOwner({ uuid: user?.uuid ?? null, version });
      setLoadState('loaded');
    }).catch((error: unknown) => {
      if (!active || !isCurrentSession(version) || error instanceof SessionChangedError) return;
      setPlaybackOwner({ uuid: user?.uuid ?? null, version });
      setError(error);
      setLoadState(error instanceof ApiError && error.status === 404 ? 'not-found' : 'error');
    });
    return () => { active = false; };
  }, [id, isRestoring, sessionVersion, user?.uuid, retryCount, isCurrentSession]);

  const back = () => router.canGoBack() ? router.back() : router.replace('/');
  if (isRestoring || loadState === 'loading' || playbackOwner?.version !== sessionVersion || playbackOwner.uuid !== (user?.uuid ?? null)) {
    return <Page scroll={false}><LoadingState /></Page>;
  }
  if (loadState === 'not-found') {
    return <Page><EmptyState title="재생할 영상을 찾을 수 없어요" description="공개된 회차가 아니거나 영상이 없어요." action="뒤로 가기" onAction={back} /></Page>;
  }
  if (loadState === 'error' || !playback) {
    const needsLogin = error instanceof ApiError && error.status === 401 && !sessionExpired;
    const denied = error instanceof ApiError && error.errorCode === 'EPISODE_ACCESS_DENIED';
    return <Page><EmptyState
      title={needsLogin ? '로그인이 필요해요' : denied ? '구매 후 재생할 수 있어요' : '영상 정보를 불러오지 못했어요'}
      description={needsLogin ? '로그인한 뒤 회차를 이용해 주세요.' : denied ? '작품의 회차 목록에서 구매할 수 있어요.' : getErrorMessage(error)}
      action={needsLogin ? '로그인' : denied && dramaId ? '회차 보기' : '다시 시도'}
      onAction={needsLogin ? () => router.push('/auth/login') : denied && dramaId ? () => router.replace({ pathname: '/drama/[id]', params: { id: dramaId, tab: 'episodes' } }) : () => setRetryCount((count) => count + 1)}
    /></Page>;
  }

  return <PlaybackVideo key={`${user?.uuid ?? 'anonymous'}:${sessionVersion}:${playback.videoUuid}`} id={id} playback={playback} dramaId={dramaId} onBack={back} onRetry={() => setRetryCount((count) => count + 1)} />;
}

function PlaybackVideo({ id, playback, dramaId, onBack, onRetry }: {
  id: string; playback: EpisodePlayback; dramaId?: string; onBack: () => void; onRetry: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const {
    isRestoring, sessionVersion, isCurrentSession, user, sessionExpired, points,
    subtitlesEnabled, preferredSubtitleLanguage,
  } = useUser();
  const [isSaved, setIsSaved] = useState(playback.isSaved);
  const [saving, setSaving] = useState(false);
  const [drama, setDrama] = useState<DramaContent | null>(null);
  const [lockedEpisode, setLockedEpisode] = useState<DramaContent['episodes'][number] | null>(null);
  const player = useVideoPlayer(playback.url, (videoPlayer) => {
    videoPlayer.currentTime = 0;
    videoPlayer.play();
  });
  const [videoFailed, setVideoFailed] = useState(player.status === 'error');
  const [buffering, setBuffering] = useState(player.status === 'loading');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [bottomControlsHeight, setBottomControlsHeight] = useState(0);
  const [isPlaying, setIsPlaying] = useState(player.playing);
  const [position, setPosition] = useState(player.currentTime);
  const [subtitlePositionMs, setSubtitlePositionMs] = useState(Math.max(0, player.currentTime * 1000));
  const [isFocused, setIsFocused] = useState(true);
  const [isSeeking, setIsSeeking] = useState(false);
  const [duration, setDuration] = useState(player.duration);
  // 영상이 끝까지 재생되면 끝 카드를 보인다. 다시 재생되면 닫는다. 다음 화로 저절로 넘어가지 않는다.
  const [ended, setEnded] = useState(false);
  const [savedError, setSavedError] = useState<unknown>(null);
  const savePending = useRef(false);
  const savedWriteRevision = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const seeking = useRef(false);
  const focused = useRef(true);
  const previousPlaybackTime = useRef<number | null>(null);
  // 지표용 재생 세션. 첫 포커스는 재생 응답의 세션을 쓰고, 포커스를 잃으면 닫으며, 다시 포커스되면 재생 API로 새 세션을 받는다.
  const [analyticsSessionId, setAnalyticsSessionId] = useState<string | null>(playback.playbackSessionId ?? null);
  const focusCount = useRef(0);
  const insets = useSafeAreaInsets();
  const subtitleTracks = playback.subtitles ?? [];
  const selectedSubtitle = subtitleTracks.find((track) => track.languageCode === preferredSubtitleLanguage)
    ?? subtitleTracks.find((track) => track.languageCode === 'ko')
    ?? subtitleTracks.find((track) => track.languageCode === 'en')
    ?? [...subtitleTracks].sort((first, second) => first.languageCode < second.languageCode ? -1 : first.languageCode > second.languageCode ? 1 : 0)[0];
  const subtitleState = useEpisodeSubtitles(selectedSubtitle, subtitlesEnabled, subtitlePositionMs);
  const subtitleText = isFocused && !videoFailed && !isSeeking && !ended ? subtitleState.text : '';
  const toggleSaved = async () => {
    if (isRestoring || savePending.current) return;
    if (!user) { router.push('/auth/login'); return; }
    const version = sessionVersion;
    const nextSaved = !isSaved;
    savePending.current = true;
    savedWriteRevision.current += 1;
    setSaving(true);
    setSavedError(null);
    try {
      if (nextSaved) await saveVideo(playback.videoUuid, 'EPISODE');
      else await removeSavedVideo(playback.videoUuid);
      if (mounted.current && isCurrentSession(version)) setIsSaved(nextSaved);
    }
    catch (error) {
      if (!mounted.current || !isCurrentSession(version)) return;
      if (error instanceof SessionChangedError || (error instanceof ApiError && error.status === 401 && sessionExpired)) return;
      setSavedError(error);
    } finally {
      savedWriteRevision.current += 1;
      savePending.current = false;
      if (mounted.current && isCurrentSession(version)) setSaving(false);
    }
  };

  useEffect(() => { setLockedEpisode(null); }, [dramaId]);

  const episodes = [...(drama?.episodes ?? [])].sort((first, second) => first.episodeNumber - second.episodeNumber);
  const currentIndex = episodes.findIndex((episode) => episode.uuid === id);
  const previousEpisode = episodes[currentIndex - 1]?.videoUuid ? episodes[currentIndex - 1] : null;
  const following = currentIndex >= 0 ? episodes[currentIndex + 1] : undefined;
  const nextEpisode = following?.videoUuid ? following : null;

  // 컨트롤은 재생 중이고 탐색 중이 아닐 때만 4초 뒤 숨긴다. 조작할 때마다 hideRequest를 올려 4초를 다시 센다.
  const [hideRequest, setHideRequest] = useState(0);
  const showControls = useCallback(() => {
    setControlsVisible(true);
    setHideRequest((count) => count + 1);
  }, []);
  useEffect(() => {
    if (!controlsVisible || !isPlaying || isSeeking) return;
    const timer = setTimeout(() => setControlsVisible(false), 4000);
    return () => clearTimeout(timer);
  }, [controlsVisible, isPlaying, isSeeking, hideRequest]);
  const toggleControls = useCallback(() => {
    if (controlsVisible) setControlsVisible(false);
    else showControls();
  }, [controlsVisible, showControls]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    setIsFocused(true);
    let active = true;
    focusCount.current += 1;
    if (focusCount.current > 1 && !isRestoring) {
      const version = sessionVersion;
      void getEpisodePlayback(id).then((result) => {
        if (!active || !isCurrentSession(version)) return;
        // 다른 영상으로 바뀌었으면 지금 재생 중인 영상과 길이가 달라 지표를 보내지 않는다.
        setAnalyticsSessionId(result.videoUuid === playback.videoUuid ? result.playbackSessionId ?? null : null);
      }).catch(() => undefined);
    }
    if (dramaId && !isRestoring) {
      const version = sessionVersion;
      const startedRevision = savedWriteRevision.current;
      void getDramaContent(dramaId).then((result) => {
        if (!active || !isCurrentSession(version)) return;
        const episode = result.episodes.find((item) => item.uuid === id && item.videoUuid === playback.videoUuid);
        if (episode && !savePending.current && savedWriteRevision.current === startedRevision) setIsSaved(episode.isSaved);
        setDrama(result);
      }).catch(() => undefined);
    }
    return () => {
      active = false;
      focused.current = false;
      setIsFocused(false);
      setAnalyticsSessionId(null);
      previousPlaybackTime.current = null;
      safePause(player);
    };
  }, [player, dramaId, id, playback.videoUuid, isRestoring, sessionVersion, isCurrentSession]));
  useEffect(() => {
    const subscription = player.addListener('statusChange', ({ status }) => {
      setBuffering(status === 'loading');
      if (status === 'error') setVideoFailed(true);
      if (status === 'readyToPlay') {
        const videoDuration = player.duration;
        if (Number.isFinite(videoDuration) && videoDuration > 0) setDuration(videoDuration);
      }
    });
    return () => subscription.remove();
  }, [player]);
  useEffect(() => {
    previousPlaybackTime.current = null;
    player.timeUpdateEventInterval = 0.1;
    const time = player.addListener('timeUpdate', ({ currentTime }) => {
      const videoDuration = player.duration;
      if (Number.isFinite(videoDuration) && videoDuration > 0) setDuration(videoDuration);
      if (!seeking.current && Number.isFinite(currentTime)) {
        setPosition(currentTime);
        setSubtitlePositionMs(Math.max(0, currentTime * 1000));
      }
    });
    const source = player.addListener('sourceLoad', ({ duration: videoDuration }) => {
      if (Number.isFinite(videoDuration) && videoDuration > 0) setDuration(videoDuration);
    });
    const playing = player.addListener('playingChange', ({ isPlaying: playingNow }) => {
      setIsPlaying(playingNow);
      if (playingNow) setEnded(false);
    });
    const end = player.addListener('playToEnd', () => setEnded(true));
    return () => {
      previousPlaybackTime.current = null;
      time.remove();
      source.remove();
      playing.remove();
      end.remove();
    };
  }, [player]);
  useEffect(() => {
    if (isRestoring || user === null || playback.durationMs <= 0) return;
    const version = sessionVersion;
    const videoUuid = playback.videoUuid;
    const tracker = createWatchProgressTracker(
      (input) => saveWatchProgress(videoUuid, input),
      () => isCurrentSession(version),
    );
    previousPlaybackTime.current = null;
    const resetSample = () => { previousPlaybackTime.current = null; };
    const time = player.addListener('timeUpdate', ({ currentTime }) => {
      if (!focused.current || !player.playing || player.status !== 'readyToPlay' || seeking.current || !Number.isFinite(currentTime)) {
        resetSample();
        return;
      }
      const lastTime = previousPlaybackTime.current;
      previousPlaybackTime.current = currentTime;
      if (lastTime === null || currentTime <= lastTime) return;
      if (currentTime - lastTime > Math.max(2, player.playbackRate * 2)) return;
      const positionMs = Math.min(playback.durationMs, Math.max(0, Math.floor(currentTime * 1000)));
      tracker.onProgress(positionMs, playback.durationMs);
    });
    const playing = player.addListener('playingChange', resetSample);
    const status = player.addListener('statusChange', resetSample);
    return () => {
      time.remove();
      playing.remove();
      status.remove();
      previousPlaybackTime.current = null;
      tracker.dispose();
    };
  }, [id, isCurrentSession, isRestoring, playback.durationMs, playback.videoUuid, player, sessionVersion, user?.uuid]);
  useEffect(() => {
    if (!isFocused || analyticsSessionId === null || playback.durationMs <= 0) return;
    const queue = analyticsQueue();
    const tracker = createPlaybackAnalyticsTracker({
      playbackSessionId: analyticsSessionId,
      durationMs: playback.durationMs,
      enqueue: queue.enqueue,
      flush: () => { void queue.flush(); },
    });
    const time = player.addListener('timeUpdate', ({ currentTime }) => {
      tracker.sample(currentTime, player.playbackRate,
        focused.current && player.playing && player.status === 'readyToPlay' && !seeking.current);
    });
    const playing = player.addListener('playingChange', ({ isPlaying: playingNow }) => {
      if (!playingNow) tracker.pause();
    });
    const status = player.addListener('statusChange', ({ status: statusNow }) => {
      if (statusNow === 'error') tracker.end();
      else tracker.interrupt();
    });
    // 끝 카드가 뜨면 끝까지 본 것으로 보낸다.
    const end = player.addListener('playToEnd', () => tracker.reachEnd());
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') return;
      tracker.background();
      void queue.flush();
    });
    return () => {
      time.remove();
      playing.remove();
      status.remove();
      end.remove();
      app.remove();
      tracker.end();
    };
  }, [analyticsSessionId, isFocused, playback.durationMs, player]);

  const formatTime = (seconds: number) => {
    const whole = Math.floor(Math.max(0, seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  };
  const openEpisodes = () => {
    if (!dramaId) return;
    safePause(player);
    router.push({ pathname: '/drama/[id]', params: { id: dramaId, tab: 'episodes' } });
  };
  const openDrama = () => {
    if (!dramaId) return;
    safePause(player);
    router.push({ pathname: '/drama/[id]', params: { id: dramaId } });
  };
  const selectEpisode = (episode: DramaContent['episodes'][number] | null) => {
    if (!episode || !dramaId) return;
    safePause(player);
    if (episode.pricePoints > 0 && !episode.isUnlocked) {
      setLockedEpisode(episode);
      return;
    }
    router.replace({ pathname: '/episode/[id]', params: {
      id: episode.uuid,
      dramaId,
    } });
  };
  const replay = () => {
    player.currentTime = 0;
    setPosition(0);
    setSubtitlePositionMs(0);
    previousPlaybackTime.current = null;
    setEnded(false);
    player.play();
  };
  const nextLocked = nextEpisode !== null && nextEpisode.pricePoints > 0 && !nextEpisode.isUnlocked;
  const needsCharge = nextLocked && user !== null && points !== null && points < nextEpisode.pricePoints;
  // 포인트가 모자라면 끝 카드에서 바로 광고를 보고 포인트를 받는다. 광고를 쓸 수 없으면 포인트 화면으로 보낸다.
  const checkingNext = isFocused && ended && nextLocked && user !== null;
  const access = usePaidAccess(checkingNext);
  const nextNeedsAccess = checkingNext && access.status !== 'allowed';
  const ad = useAdReward(checkingNext && needsCharge && access.status === 'allowed', access.handleError);
  const adBusy = ad.phase !== 'idle';
  const openNext = () => {
    if (nextNeedsAccess) return;
    if (needsCharge) {
      safePause(player);
      if (ad.canWatch) void ad.watch();
      else router.push('/points');
      return;
    }
    selectEpisode(nextEpisode);
  };
  const chargeLabel = adRewardBusyLabel(ad)
    ?? (ad.available && ad.status === 'loading' ? '불러오는 중…'
      : ad.canWatch && ad.offer ? `광고 보고 ${formatPoints(ad.offer.rewardPoints)} 받기` : '포인트 확인하기');
  const isLastEpisode = currentIndex >= 0 && !following;
  const endTitle = isLastEpisode ? '마지막 화까지 다 봤어요' : following && !nextEpisode ? `${following.episodeNumber}화 준비 중` : null;
  const endNote = nextEpisode
    ? `${playback.episodeNumber}화가 끝났어요. 다음은 ${nextEpisode.episodeNumber}화${episodeName(nextEpisode)}.`
    : endTitle ? `${endTitle}.` : `${playback.episodeNumber}화가 끝났어요.`;
  const endNoteRef = useRef(endNote);
  endNoteRef.current = endNote;
  useEffect(() => {
    // 끝 카드가 나올 때 한 번만 알린다.
    if (ended) AccessibilityInfo.announceForAccessibility(endNoteRef.current);
  }, [ended]);
  const shareEpisode = () => {
    void Share.share({ message: `${drama?.title ? `${drama.title} · ` : ''}${playback.title || `${playback.episodeNumber}화`}` });
  };

  const bufferingIndicator = <ActivityIndicator accessible accessibilityRole="progressbar" accessibilityLabel="영상 불러오는 중" accessibilityState={{ busy: true }} size="large" color={colors.onMedia} />;

  return <View style={styles.fullscreen}>
    <StatusBar hidden />
    {/* 다시 시도는 재생 API를 새로 불러 새 URL로 플레이어를 다시 만든다. 계정 변경·401·403·404 처리는 상위 화면이 그대로 맡는다. */}
    {videoFailed ? <View testID="playback-error" style={styles.error}>
      <EmptyState title="영상을 재생할 수 없어요" description="잠시 후 다시 시도해 주세요." action="다시 시도" onAction={onRetry} />
      <Button label="뒤로 가기" variant="secondary" onPress={onBack} style={styles.errorBack} />
    </View> : <>
      <VideoView player={player} nativeControls={false} contentFit="contain" style={[StyleSheet.absoluteFill, styles.video]} />
      {/* 아래 컨트롤이 보이면 자막을 그 위로 올리고, 숨으면 영상 아래쪽에 둔다. */}
      {subtitleText ? <View testID="subtitle-overlay" pointerEvents="none" style={[styles.subtitleOverlay, { bottom: controlsVisible && bottomControlsHeight > 0 ? bottomControlsHeight + spacing.xs : insets.bottom + spacing.xl }]}>
        <AppText accessibilityRole="text" style={styles.subtitleText}>{subtitleText}</AppText>
      </View> : null}
      <Pressable style={StyleSheet.absoluteFill} onPress={toggleControls} accessibilityLabel="재생 컨트롤 표시 또는 숨기기" />
      {/* 버퍼링 중 가운데 버튼이 보이면 그 안의 아이콘을 로딩 표시로 바꾸고, 버튼이 없을 때만 가운데에 따로 띄운다. */}
      {buffering && !(controlsVisible && !ended) ? <View pointerEvents="none" style={styles.buffering}>{bufferingIndicator}</View> : null}
      {(controlsVisible || ended) && <>
        <View style={[styles.topControls, { paddingTop: insets.top + 6 }]}>
          <Pressable onPress={() => { safePause(player); onBack(); }} accessibilityRole="button" accessibilityLabel="닫기" style={styles.iconButton}>
            <Icon name="x" color={colors.onMedia} />
          </Pressable>
          <View style={styles.heading}>
            <AppText style={styles.episodeTitle}>{playback.episodeNumber}화</AppText>
          </View>
        </View>
        <View style={[styles.sideActions, ended && styles.sideActionsAboveEndCard]}>
          <Pressable disabled={isRestoring || saving} onPress={() => void toggleSaved()} accessibilityRole="button" accessibilityLabel="저장" accessibilityState={{ disabled: isRestoring || saving, busy: saving, selected: isSaved }} style={styles.sideAction}>
            <Icon name="bookmark" color={colors.onMedia} />
            <AppText weight={isSaved ? 'bold' : 'regular'} style={styles.actionLabel}>저장</AppText>
          </Pressable>
          {savedError ? <AppText accessibilityRole="alert" style={styles.actionLabel}>{getErrorMessage(savedError)}</AppText> : null}
          {dramaId ? <Pressable onPress={openEpisodes} accessibilityRole="button" accessibilityLabel="전체 회차" style={styles.sideAction}>
            <Icon name="layers" color={colors.onMedia} />
            <AppText style={styles.actionLabel}>회차</AppText>
          </Pressable> : null}
          <Pressable onPress={shareEpisode} accessibilityRole="button" accessibilityLabel="회차 공유" style={styles.sideAction}>
            <Icon name="share-2" color={colors.onMedia} />
            <AppText style={styles.actionLabel}>공유</AppText>
          </Pressable>
        </View>
        {ended ? null : <Pressable
          style={styles.playPause}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? '일시정지' : '재생'}
          accessibilityState={{ busy: buffering }}
          onPress={() => {
            if (isPlaying) player.pause(); else player.play();
            showControls();
          }}
        >
          {buffering ? bufferingIndicator : <Icon name={isPlaying ? 'pause' : 'play'} size={34} color={colors.onMedia} />}
        </Pressable>}
        {/* 아래 35%만 투명에서 검정으로 어두워져 그림 위 글자를 읽게 한다. */}
        <LinearGradient pointerEvents="none" colors={['transparent', colors.mediaBack, colors.night]} locations={[0, 0.45, 1]} style={styles.bottomShade} />
        <View testID="playback-bottom-controls" onLayout={(event) => setBottomControlsHeight(event.nativeEvent.layout.height)} style={[styles.bottomControls, { paddingBottom: insets.bottom + spacing.sm }]}>
          {ended ? <View style={styles.endCard} accessibilityLabel={`${playback.episodeNumber}화 끝`}>
            <AppText style={styles.endCaption}>{playback.episodeNumber}화 끝</AppText>
            {nextEpisode ? <>
              <AppText weight="bold" accessibilityRole="header" style={styles.endTitle}>다음 · {nextEpisode.episodeNumber}화{episodeName(nextEpisode)}</AppText>
              {nextEpisode.synopsis ? <AppText numberOfLines={2} style={styles.endLine}>“{nextEpisode.synopsis}”</AppText> : null}
              {nextLocked ? <AppText weight="semibold" style={styles.endCost}>
                {[`${nextEpisode.episodeNumber}화`, formatPoints(nextEpisode.pricePoints), user !== null && points !== null ? `내 포인트 ${formatPoints(points)}` : null].filter(Boolean).join(' · ')}
              </AppText> : null}
              {/* TODO(backend): 엿보기 재생이 생기면 잠긴 다음 화에 "3초 엿보기" 보조 버튼을 덧붙인다. */}
              {nextNeedsAccess ? <View style={styles.endAccess}><PaidAccessNotice access={access} /></View> : <Button
                label={!nextLocked ? `${nextEpisode.episodeNumber}화 보기` : needsCharge ? chargeLabel : `${formatPoints(nextEpisode.pricePoints)}로 ${nextEpisode.episodeNumber}화 열기`}
                disabled={needsCharge && (adBusy || (ad.available && ad.status === 'loading'))}
                onPress={openNext}
                style={styles.endPrimary}
              />}
              {needsCharge && ad.error ? <AppText accessibilityRole="alert" style={styles.endLine}>{getErrorMessage(ad.error)}</AppText> : null}
            </> : <>
              {endTitle ? <AppText weight="bold" accessibilityRole="header" style={styles.endTitle}>{endTitle}</AppText> : null}
              {/* TODO(backend): 순위 데이터가 생기면 아직 시작하지 않은 작품 하나를 "다음으로 볼 작품"으로 제안한다. */}
              <Pressable onPress={replay} accessibilityRole="button" accessibilityLabel="처음부터 다시 보기" style={styles.endAction}>
                <Icon name="rotate-ccw" size={17} color={colors.onMedia} />
                <AppText weight="semibold" style={styles.endActionText}>처음부터 다시 보기</AppText>
              </Pressable>
            </>}
          </View> : <>
          {drama?.productionCompany ? <AppText style={styles.studio}>{drama.productionCompany}</AppText> : null}
          {dramaId ? <Pressable onPress={openDrama} accessibilityRole="button" accessibilityLabel={`${drama?.title ?? playback.title ?? `${playback.episodeNumber}화`} 작품 상세 보기`} style={styles.bottomTitleButton}>
            <AppText weight="bold" numberOfLines={1} style={styles.bottomTitle}>{drama?.title ?? playback.title ?? `${playback.episodeNumber}화`}</AppText>
            <Icon name="chevron-right" color={colors.onMedia} size={21} />
          </Pressable> : <AppText weight="bold" numberOfLines={1} style={styles.bottomTitle}>{playback.title ?? `${playback.episodeNumber}화`}</AppText>}
          <View style={styles.episodeInfo}>
            <AppText style={styles.episodeText}>
              {[drama?.genres.map((genre) => genre.name).join(' · '), `${playback.episodeNumber}화${episodes.length > 0 ? ` / 총 ${episodes.length}화` : ''}`].filter(Boolean).join(' · ')}
            </AppText>
            <AppText style={styles.time}>{formatTime(position)} / {formatTime(duration)}</AppText>
          </View>
          <View style={styles.episodeNavigation}>
            <Pressable disabled={!previousEpisode} onPress={() => selectEpisode(previousEpisode)} accessibilityRole="button" accessibilityLabel="이전 화" accessibilityState={{ disabled: !previousEpisode }} style={[styles.episodeButton, !previousEpisode && styles.disabledEpisodeButton]}>
              <Icon name="chevron-left" size={16} color={colors.onMedia} /><AppText style={styles.episodeButtonText}>이전 화</AppText>
            </Pressable>
            <Pressable disabled={!nextEpisode} onPress={() => selectEpisode(nextEpisode)} accessibilityRole="button" accessibilityLabel="다음 화" accessibilityState={{ disabled: !nextEpisode }} style={[styles.episodeButton, !nextEpisode && styles.disabledEpisodeButton]}>
              <AppText style={styles.episodeButtonText}>다음 화</AppText><Icon name="chevron-right" size={16} color={colors.onMedia} />
            </Pressable>
          </View>
          </>}
          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={Math.max(duration, 1)}
            value={position}
            disabled={duration <= 0}
            minimumTrackTintColor={colors.onMedia}
            maximumTrackTintColor={colors.mediaTrack}
            thumbTintColor={colors.onMedia}
            onSlidingStart={() => {
              seeking.current = true;
              setIsSeeking(true);
              previousPlaybackTime.current = null;
            }}
            onValueChange={setPosition}
            onSlidingComplete={(value) => {
              player.currentTime = value;
              setSubtitlePositionMs(Math.max(0, value * 1000));
              setEnded(false);
              seeking.current = false;
              setIsSeeking(false);
              previousPlaybackTime.current = null;
              showControls();
            }}
          />
        </View>
      </>}
    </>}
    <EpisodeUnlockDialog
      episode={lockedEpisode}
      dramaTitle={drama?.title ?? '작품'}
      onClose={() => setLockedEpisode(null)}
      onCharge={() => {
        setLockedEpisode(null);
        router.push(user === null ? '/auth/login' : '/points');
      }}
      onPurchased={(episode) => {
        if (!dramaId) return;
        router.replace({
          pathname: '/episode/[id]',
          params: { id: episode.uuid, dramaId },
        });
      }}
    />
  </View>;
}

const formatPoints = (value: number) => `${value.toLocaleString('ko-KR')}P`;
/** 회차 제목이 "N화"뿐이면 번호와 겹치므로 적지 않는다. */
const episodeName = (episode: DramaContent['episodes'][number]) =>
  episode.title && episode.title !== `${episode.episodeNumber}화` ? ` ${episode.title}` : '';

const useStyles = createThemedStyles((colors) => ({
  fullscreen: { flex: 1, backgroundColor: colors.night, justifyContent: 'center' },
  video: { width: '100%', height: '100%' },
  // 재생기 바탕은 늘 검정이라, 오류 안내는 테마 바탕 위에 둬야 라이트 모드 글자가 보인다.
  error: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.background },
  errorBack: { marginTop: spacing.sm },
  buffering: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  topControls: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingBottom: spacing.md, backgroundColor: colors.mediaScrim },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1 },
  episodeTitle: { color: colors.onMediaMuted, ...textSizes.label14 },
  sideActions: { position: 'absolute', right: spacing.md, bottom: 190, alignItems: 'center', gap: spacing.md },
  sideAction: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: spacing.xxs },
  sideActionsAboveEndCard: { bottom: 320 },
  // 밝은 장면 위에서도 읽히도록 옆 버튼 글자에 그림자를 둔다.
  actionLabel: { color: colors.onMedia, ...textSizes.badge11, textShadowColor: colors.mediaShadow, textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
  playPause: { alignSelf: 'center', width: 68, height: 68, borderRadius: 34, backgroundColor: colors.mediaScrim, alignItems: 'center', justifyContent: 'center' },
  bottomShade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: '35%' },
  bottomControls: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: spacing.md, paddingTop: spacing.lg },
  studio: { color: colors.onMediaMuted, ...textSizes.caption12 },
  bottomTitleButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  bottomTitle: { flex: 1, color: colors.onMedia, ...textSizes.body18 },
  episodeInfo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  episodeText: { color: colors.onMedia, ...textSizes.caption12 },
  time: { color: colors.onMedia, ...textSizes.caption12, fontVariant: ['tabular-nums'] },
  episodeNavigation: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.sm },
  episodeButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.sm, backgroundColor: colors.mediaFill, borderWidth: 1, borderColor: colors.mediaLine, borderRadius: radius.pill },
  disabledEpisodeButton: { opacity: 0.38 },
  episodeButtonText: { color: colors.onMediaMuted, ...textSizes.caption12 },
  slider: { width: '100%', height: 44 },
  endCard: { marginBottom: spacing.xs },
  endCaption: { color: colors.onMediaMuted, ...textSizes.caption12 },
  endTitle: { marginTop: spacing.xxs, color: colors.onMedia, ...textSizes.body18 },
  endLine: { marginTop: spacing.xxs, color: colors.onMedia, ...textSizes.label14 },
  endCost: { marginTop: spacing.xs, color: colors.onMediaMuted, fontVariant: ['tabular-nums'], ...textSizes.caption12 },
  endAccess: { marginTop: spacing.sm, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surface },
  endPrimary: { marginTop: spacing.md },
  endAction: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.md, borderWidth: 1, borderColor: colors.mediaLine, borderRadius: radius.pill, backgroundColor: colors.mediaFill },
  endActionText: { color: colors.onMedia, ...textSizes.label14 },
  subtitleOverlay: { position: 'absolute', left: spacing.md, right: spacing.md, alignItems: 'center', justifyContent: 'center' },
  subtitleText: { maxWidth: '100%', paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.mediaBack, color: colors.onMedia, ...textSizes.body18, textAlign: 'center' },
}));
