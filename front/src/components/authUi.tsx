import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions, type TextStyle } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { AppText, Icon, Peeka, type IconName } from '@/components/ui';
import { palettes, radius } from '@/common/theme/tokens';
import { createThemedStyles, useColors } from '@/common/theme/theme';

/** Keep Korean words together on web. */
export const keepAll = (Platform.OS === 'web' ? { wordBreak: 'keep-all' } : {}) as TextStyle;

export function AuthNotice({ text }: { text: string }): React.JSX.Element {
  const styles = useStyles();
  const colors = useColors();
  return <View style={styles.notice}>
    <Icon name="info" size={16} color={colors.muted} />
    <AppText style={[styles.noticeText, keepAll]}>{text}</AppText>
  </View>;
}

export function AuthStatus({ icon, title, description }: { icon: IconName; title: string; description: string }): React.JSX.Element {
  const styles = useStyles();
  const colors = useColors();
  return <View accessibilityLiveRegion="polite" style={styles.status}>
    <View style={styles.statusIcon}><Icon name={icon} size={22} color={colors.accent} /></View>
    <AppText weight="bold" style={styles.statusTitle}>{title}</AppText>
    <AppText style={styles.statusDescription}>{description}</AppText>
  </View>;
}

/** 로그인·로그인 중 화면은 앱 모드와 상관없이 어두운 포스터 배경을 쓴다. */
export const authDark = palettes.dark;

const TILE_WIDTH = 128;
const TILE_GAP = 10;
const ROWS = 5;

/** 기울인 포스터 묶음 위에 어두운 막과 아래로 갈수록 검게 지는 그러데이션을 깐다. 포스터가 없으면 빈 칸만 보인다. */
export function AuthBackdrop({ posters, children }: { posters: readonly string[]; children: ReactNode }): React.JSX.Element {
  const { width } = useWindowDimensions();
  const columns = Math.ceil((width * 1.7) / (TILE_WIDTH + TILE_GAP)) + 1;
  const spread = columns * (TILE_WIDTH + TILE_GAP);
  return <View style={darkStyles.root}>
    <StatusBar style="light" />
    <View pointerEvents="none" aria-hidden style={darkStyles.collageClip}>
      <View style={[darkStyles.collage, { width: spread, left: (width - spread) / 2 }]}>
        {Array.from({ length: columns }, (_, column) => <View key={column} style={[darkStyles.column, column % 2 === 1 && darkStyles.columnOffset]}>
          {Array.from({ length: ROWS }, (_, row) => {
            const uri = posters.length > 0 ? posters[(column * 2 + row) % posters.length] : null;
            return uri ? <Image key={row} source={{ uri }} contentFit="cover" transition={400} accessible={false} style={darkStyles.tile} />
              : <View key={row} style={darkStyles.tile} />;
          })}
        </View>)}
      </View>
      <LinearGradient colors={['#0C0C0E8C', '#0C0C0EC7', authDark.night]} locations={[0, 0.42, 0.74]} style={StyleSheet.absoluteFill} />
    </View>
    {children}
  </View>;
}

/** 병아리 로고와 peeka 글자. */
export function AuthWordmark({ label }: { label?: string }): React.JSX.Element {
  return <View style={darkStyles.wordmarkRow}>
    <Peeka slot="logo" size={52} style={darkStyles.logoMark} />
    <AppText weight="extrabold" accessibilityRole={label ? 'header' : undefined} accessibilityLabel={label} style={darkStyles.wordmark}>peeka</AppText>
  </View>;
}

const darkStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: authDark.night },
  collageClip: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  collage: { position: 'absolute', top: -150, flexDirection: 'row', gap: TILE_GAP, transform: [{ rotate: '-12deg' }] },
  column: { width: TILE_WIDTH, gap: TILE_GAP },
  columnOffset: { marginTop: 72 },
  tile: { width: TILE_WIDTH, aspectRatio: 2 / 3, borderRadius: radius.md, backgroundColor: authDark.surface },
  wordmarkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  logoMark: { borderRadius: 14, backgroundColor: authDark.lavender },
  wordmark: { color: authDark.onMedia, fontSize: 44, lineHeight: 52, letterSpacing: -1.8 },
});

const useStyles = createThemedStyles((colors) => ({
  notice: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 6 },
  noticeText: { color: colors.muted, fontSize: 14, lineHeight: 21, flexShrink: 1 },
  status: { alignItems: 'center', gap: 8, padding: 22, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  statusIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.elevated, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  statusTitle: { fontSize: 19, lineHeight: 27, textAlign: 'center', ...keepAll },
  statusDescription: { color: colors.muted, fontSize: 16, lineHeight: 24, textAlign: 'center', ...keepAll },
}));
