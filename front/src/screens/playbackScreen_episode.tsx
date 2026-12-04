import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Modal, Pressable, Share, StyleSheet, Switch, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { VideoView, useVideoPlayer } from 'expo-video';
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

  return <PlaybackVideo key={`${user?.uuid ?? 'anonymous'}:${sessionVersion}:${playback.videoUuid}`} id={id} playback={playback} dramaId={dramaId} onBack={back} />;
}

function PlaybackVideo({ id, playback, dramaId, onBack }: {
  id: string; playback: EpisodePlayback; dramaId?: string; onBack: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const {
    isRestoring, sessionVersion, isCurrentSession, user, sessionExpired, points,
    subtitlesEnabled, setSubtitlesEnabled, preferredSubtitleLanguage, setPreferredSubtitleLanguage,
  } = useUser();
  const [isSaved, setIsSaved] = useState(playback.isSaved);
  const [saving, setSaving] = useState(false);
  const [drama, setDrama] = useState<DramaContent | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lockedEpisode, setLockedEpisode] = useState<DramaContent['episodes'][number] | null>(null);
  const player = useVideoPlayer(playback.url, (videoPlayer) => {
    videoPlayer.currentTime = 0;
    videoPlayer.play();
  });
  const [videoFailed, setVideoFailed] = useState(player.status === 'error');
  const [controlsVisible, setControlsVisible] = useState(true);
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
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(player.playbackRate);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  const previousEpisode = currentIndex > 0 ? episodes[currentIndex - 1] : null;
  const nextEpisode = currentIndex >= 0 ? episodes[currentIndex + 1] ?? null : null;

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);
  const showControls = useCallback(() => {
    clearHideTimer();
    setControlsVisible(true);
    hideTimer.current = setTimeout(() => setControlsVisible(false), 4000);
  }, [clearHideTimer]);
  const toggleControls = useCallback(() => {
    if (controlsVisible) {
      clearHideTimer();
      setControlsVisible(false);
      setSpeedMenuOpen(false);
    } else {
      showControls();
    }
  }, [clearHideTimer, controlsVisible, showControls]);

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
      player.pause();
    };
  }, [player, dramaId, id, playback.videoUuid, isRestoring, sessionVersion, isCurrentSession]));
  useEffect(() => {
    const subscription = player.addListener('statusChange', ({ status }) => {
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
    const rate = player.addListener('playbackRateChange', ({ playbackRate: rateNow }) => setPlaybackRate(rateNow));
    return () => {
      previousPlaybackTime.current = null;
      time.remove();
      source.remove();
      playing.remove();
      end.remove();
      rate.remove();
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
  useEffect(() => {
    showControls();
    return clearHideTimer;
  }, [clearHideTimer, showControls]);

  const formatTime = (seconds: number) => {
    const whole = Math.floor(Math.max(0, seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  };
  const openEpisodes = () => {
    if (!dramaId) return;
    player.pause();
    router.push({ pathname: '/drama/[id]', params: { id: dramaId, tab: 'episodes' } });
  };
  const openDrama = () => {
    if (!dramaId) return;
    player.pause();
    router.push({ pathname: '/drama/[id]', params: { id: dramaId } });
  };
  const selectEpisode = (episode: DramaContent['episodes'][number] | null) => {
    if (!episode || !dramaId) return;
    player.pause();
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
      player.pause();
      if (ad.canWatch) void ad.watch();
      else router.push('/points');
      return;
    }
    selectEpisode(nextEpisode);
  };
  const chargeLabel = adRewardBusyLabel(ad)
    ?? (ad.available && ad.status === 'loading' ? '불러오는 중…'
      : ad.canWatch && ad.offer ? `광고 보고 ${formatPoints(ad.offer.rewardPoints)} 받기` : '포인트 확인하기');
  const isLastEpisode = currentIndex >= 0 && nextEpisode === null;
  const endNote = nextEpisode
    ? `${playback.episodeNumber}화가 끝났어요. 다음은 ${nextEpisode.episodeNumber}화${episodeName(nextEpisode)}.`
    : isLastEpisode ? '마지막 화까지 다 봤어요.' : `${playback.episodeNumber}화가 끝났어요.`;
  const endNoteRef = useRef(endNote);
  endNoteRef.current = endNote;
  useEffect(() => {
    // 끝 카드가 나올 때 한 번만 알린다.
    if (ended) AccessibilityInfo.announceForAccessibility(endNoteRef.current);
  }, [ended]);
  const shareEpisode = () => {
    void Share.share({ message: `${drama?.title ? `${drama.title} · ` : ''}${playback.title || `${playback.episodeNumber}화`}` });
  };

  return <View style={styles.fullscreen}>
    <StatusBar hidden />
    {videoFailed ? <View style={styles.error}><EmptyState title="영상을 재생할 수 없어요" description="잠시 후 다시 시도해 주세요." action="뒤로 가기" onAction={onBack} /></View> : <>
      <VideoView player={player} nativeControls={false} contentFit="contain" style={[StyleSheet.absoluteFill, styles.video]} />
      {subtitleText ? <View pointerEvents="none" style={[styles.subtitleOverlay, { bottom: insets.bottom + 154 }]}>
        <AppText accessibilityRole="text" style={styles.subtitleText}>{subtitleText}</AppText>
      </View> : null}
      <Pressable style={StyleSheet.absoluteFill} onPress={toggleControls} accessibilityLabel="재생 컨트롤 표시 또는 숨기기" />
      {(controlsVisible || ended) && <>
        <View style={[styles.topControls, { paddingTop: insets.top + 6 }]}>
          <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="닫기" style={styles.iconButton}>
            <Icon name="x" color={colors.onMedia} />
          </Pressable>
          <View style={styles.heading}>
            <AppText style={styles.episodeTitle}>{playback.episodeNumber}화</AppText>
          </View>
          <Pressable onPress={() => setSpeedMenuOpen((open) => !open)} accessibilityRole="button" accessibilityLabel="재생 속도" style={styles.speedButton}>
            <AppText weight="semibold" style={styles.speedText}>{playbackRate}x</AppText>
          </Pressable>
          <Pressable onPress={() => { setSpeedMenuOpen(false); setSettingsOpen(true); }} accessibilityRole="button" accessibilityLabel="더보기 설정" style={styles.moreButton}>
            <Icon name="more-horizontal" color={colors.onMedia} size={24} />
          </Pressable>
        </View>
        {speedMenuOpen && <View style={[styles.speedMenu, { top: insets.top + 60 }]}>
          {[1, 1.25, 1.5, 2].map((rate) => <Pressable key={rate} onPress={() => {
            player.playbackRate = rate;
            setSpeedMenuOpen(false);
            showControls();
          }} style={styles.speedOption} accessibilityRole="button" accessibilityLabel={`${rate}배속`}>
            <AppText style={[styles.speedOptionText, playbackRate === rate && styles.activeSpeed]}>{rate}x</AppText>
          </Pressable>)}
        </View>}
        <View style={[styles.sideActions, ended && styles.sideActionsAboveEndCard]}>
          <Pressable disabled={isRestoring || saving} onPress={() => void toggleSaved()} accessibilityRole="button" accessibilityLabel="저장" accessibilityState={{ disabled: isRestoring || saving, busy: saving, selected: isSaved }} style={styles.sideAction}>
            <Icon name="bookmark" color={isSaved ? colors.lavender : colors.onMedia} />
            <AppText style={[styles.actionLabel, isSaved && styles.savedLabel]}>저장</AppText>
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
          onPress={() => {
            if (isPlaying) player.pause(); else player.play();
            showControls();
          }}
        >
          <Icon name={isPlaying ? 'pause' : 'play'} size={34} color={colors.onMedia} />
        </Pressable>}
        <View style={[styles.bottomControls, { paddingBottom: insets.bottom + 12 }]}>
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
              {isLastEpisode ? <AppText weight="bold" accessibilityRole="header" style={styles.endTitle}>마지막 화까지 다 봤어요</AppText> : null}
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
            minimumTrackTintColor={colors.lavender}
            maximumTrackTintColor={colors.mediaTrack}
            thumbTintColor={colors.lavender}
            onSlidingStart={() => {
              seeking.current = true;
              setIsSeeking(true);
              previousPlaybackTime.current = null;
              clearHideTimer();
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
    <Modal visible={settingsOpen} transparent animationType="fade" onRequestClose={() => setSettingsOpen(false)} statusBarTranslucent>
      <View style={styles.settingsBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setSettingsOpen(false)} accessibilityRole="button" accessibilityLabel="더보기 메뉴 닫기" />
        <View style={styles.settingsDialog} accessibilityRole="alert" accessibilityLabel="재생 설정">
          <View style={styles.settingsHeader}>
            <AppText weight="bold" style={styles.settingsTitle}>재생 설정</AppText>
            <Pressable onPress={() => setSettingsOpen(false)} accessibilityRole="button" accessibilityLabel="닫기" style={styles.settingsClose}><Icon name="x" color={colors.muted} /></Pressable>
          </View>
          <View style={styles.settingsRow}>
            <View style={styles.settingsCopy}>
              <AppText weight="semibold">자막 표시</AppText>
              <AppText style={styles.settingsNote}>
                {subtitleState.status === 'loading' ? '자막을 불러오는 중이에요'
                  : subtitleState.status === 'unavailable' ? '제공되는 자막이 없어요'
                    : subtitleState.status === 'error' ? '자막을 불러오지 못했어요' : '언어를 선택해 주세요.'}
              </AppText>
            </View>
            <Switch
              accessibilityRole="switch"
              accessibilityLabel="자막 표시"
              disabled={subtitleState.status !== 'ready'}
              value={subtitlesEnabled}
              onValueChange={setSubtitlesEnabled}
            />
          </View>
          {subtitleTracks.length > 0 ? <View style={styles.subtitleLanguages}>
            {subtitleTracks.map((track) => {
              const selected = track.languageCode === selectedSubtitle?.languageCode;
              const label = track.languageCode === 'ko' ? '한국어' : track.languageCode === 'en' ? 'English' : track.languageCode;
              return <Pressable
                key={track.languageCode}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                onPress={() => setPreferredSubtitleLanguage(track.languageCode)}
                style={[styles.subtitleLanguage, selected && styles.selectedSubtitleLanguage]}
              ><AppText style={styles.subtitleLanguageText}>{label}</AppText></Pressable>;
            })}
          </View> : null}
          <View style={[styles.settingsRow, styles.lastSettingsRow]}>
            <View style={styles.settingsCopy}><AppText weight="semibold">신고</AppText><AppText style={styles.settingsNote}>신고 기능을 준비하고 있어요.</AppText></View>
            <AppText style={styles.settingsDisabled}>준비 중</AppText>
          </View>
          <Button label="닫기" variant="secondary" onPress={() => setSettingsOpen(false)} style={styles.settingsDismiss} />
        </View>
      </View>
    </Modal>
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
  error: { flex: 1, justifyContent: 'center', padding: 22 },
  topControls: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: colors.mediaScrim },
  iconButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, gap: 1 },
  episodeTitle: { color: colors.onMediaMuted, fontSize: 11 },
  speedButton: { minWidth: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  speedText: { color: colors.onMedia, fontSize: 13 },
  moreButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  speedMenu: { position: 'absolute', right: 17, zIndex: 5, backgroundColor: colors.night, borderRadius: 12, padding: 5 },
  speedOption: { minWidth: 68, minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  speedOptionText: { color: colors.onMedia, fontSize: 13 },
  activeSpeed: { color: colors.lavender },
  sideActions: { position: 'absolute', right: 15, bottom: 190, alignItems: 'center', gap: 19 },
  sideAction: { minWidth: 50, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 4 },
  sideActionsAboveEndCard: { bottom: 320 },
  actionLabel: { color: colors.onMedia, fontSize: 10, lineHeight: 14 },
  savedLabel: { color: colors.lavender },
  playPause: { alignSelf: 'center', width: 68, height: 68, borderRadius: 34, backgroundColor: colors.mediaScrim, alignItems: 'center', justifyContent: 'center' },
  bottomControls: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 20, paddingTop: 25, backgroundColor: colors.mediaScrim },
  studio: { color: colors.onMediaMuted, fontSize: 12, lineHeight: 18 },
  bottomTitleButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 7 },
  bottomTitle: { flex: 1, color: colors.onMedia, fontSize: 21, lineHeight: 28 },
  episodeInfo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  episodeText: { color: colors.onMedia, fontSize: 12 },
  time: { color: colors.onMedia, fontSize: 12, fontVariant: ['tabular-nums'] },
  episodeNavigation: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
  episodeButton: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.sm, backgroundColor: colors.mediaFill, borderWidth: 1, borderColor: colors.mediaLine, borderRadius: radius.pill },
  disabledEpisodeButton: { opacity: 0.38 },
  episodeButtonText: { color: colors.onMediaMuted, fontSize: 12 },
  slider: { width: '100%', height: 34, marginTop: 2 },
  endCard: { marginBottom: spacing.xs },
  endCaption: { color: colors.onMediaMuted, ...textSizes.caption12 },
  endTitle: { marginTop: spacing.xxs, color: colors.onMedia, ...textSizes.body18 },
  endLine: { marginTop: spacing.xxs, color: colors.onMedia, ...textSizes.label14 },
  endCost: { marginTop: spacing.xs, color: colors.onMediaMuted, fontVariant: ['tabular-nums'], ...textSizes.caption12 },
  endAccess: { marginTop: spacing.sm, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surface },
  endPrimary: { marginTop: spacing.md },
  endAction: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.md, borderWidth: 1, borderColor: colors.mediaLine, borderRadius: radius.pill, backgroundColor: colors.mediaFill },
  endActionText: { color: colors.onMedia, ...textSizes.label14 },
  settingsBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22, backgroundColor: colors.backdrop },
  settingsDialog: { width: '100%', maxWidth: 420, padding: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 20, borderCurve: 'continuous' },
  settingsHeader: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  settingsTitle: { fontSize: 20, lineHeight: 28 },
  settingsClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  settingsRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  subtitleLanguages: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  subtitleLanguage: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border },
  selectedSubtitleLanguage: { borderColor: colors.accent, backgroundColor: colors.elevated },
  subtitleLanguageText: { fontSize: 12 },
  subtitleOverlay: { position: 'absolute', left: 20, right: 20, alignItems: 'center', justifyContent: 'center' },
  subtitleText: { maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.mediaBack, color: colors.onMedia, fontSize: 17, lineHeight: 24, textAlign: 'center' },
  lastSettingsRow: { borderBottomWidth: 0 },
  settingsCopy: { flex: 1, gap: 3 },
  settingsNote: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  settingsDisabled: { color: colors.muted, fontSize: 11 },
  settingsDismiss: { marginTop: 10 },
}));
