import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { AppText, Icon, Page } from '@/components/ui';
import { AuthBackdrop, AuthWordmark, authDark, keepAll } from '@/components/authUi';
import { getErrorMessage } from '@/common/http/errorMessages';
import { resolveApiImageUrl } from '@/common/media';
import { getDramaList } from '@/features/drama/dramaContent';
import { SocialLoginCancelledError, type SocialProviderKey } from '@/features/auth/socialLogin';
import { beginSocialLogin } from '@/features/auth/socialLoginFlow';
import { useUser } from '@/features/user/UserProvider';

// 소셜 로그인 버튼은 각 서비스의 브랜드 색과 로고를 그대로 쓴다(앱 토큰 밖의 예외).
const providers = [
  { key: 'kakao', name: '카카오', logo: require('../../assets/images/auth/kakao.png'), background: '#FEE500', label: '#000000D9' },
  { key: 'naver', name: '네이버', logo: require('../../assets/images/auth/naver.png'), background: '#03C75A', label: '#FFFFFF' },
  { key: 'google', name: 'Google', logo: require('../../assets/images/auth/google.png'), background: '#FFFFFF', label: '#1F1F1F', border: '#747775' },
] as const satisfies readonly { key: SocialProviderKey; name: string; logo: number; background: string; label: string; border?: string }[];

export function AuthLoginScreen(): React.JSX.Element {
  const router = useRouter();
  const { socialLogin } = useUser();
  const [pending, setPending] = useState<SocialProviderKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posters, setPosters] = useState<string[]>([]);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    // 배경 포스터는 꾸밈이라 불러오지 못해도 화면을 그대로 쓴다.
    getDramaList({ page: 1 }).then((page) => {
      const urls = page.items.flatMap((item) => resolveApiImageUrl(item.imageUrls.poster) ?? []);
      if (mounted.current && urls.length > 0) setPosters(urls);
    }).catch(() => undefined);
  }, []);
  const leave = () => router.canGoBack() ? router.back() : router.replace('/');

  const start = async (provider: SocialProviderKey) => {
    if (pending !== null) return;
    setPending(provider);
    setError(null);
    try {
      const result = await beginSocialLogin(provider, socialLogin);
      if (result === 'redirecting' || !mounted.current) return;
      router.replace(result.onboardingRequired ? '/auth/onboarding' : '/');
    } catch (reason) {
      if (!mounted.current) return;
      setError(reason instanceof SocialLoginCancelledError ? '로그인을 취소했어요.' : getErrorMessage(reason));
    }
    if (mounted.current) setPending(null);
  };

  return <AuthBackdrop posters={posters}>
    <Page style={styles.transparent} contentStyle={styles.page}>
      <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={leave} style={styles.close}>
        <Icon name="x" size={26} color={authDark.onMedia} />
      </Pressable>
      <View style={styles.brand}>
        <AuthWordmark label="peeka 로그인" />
        <View>
          <AppText weight="bold" style={[styles.tagline, keepAll]}>1분이면 빠져드는 이야기,</AppText>
          <AppText weight="bold" style={[styles.tagline, keepAll]}>지금 살짝 엿보세요</AppText>
        </View>
      </View>
      <View style={styles.actions}>
        {providers.map((provider) => <Pressable key={provider.key} accessibilityRole="button" accessibilityLabel={`${provider.name}로 계속하기`}
          onPress={() => void start(provider.key)} disabled={pending !== null} accessibilityState={{ disabled: pending !== null, busy: pending === provider.key }}
          style={({ pressed }) => [styles.provider, { backgroundColor: provider.background },
            'border' in provider && { borderWidth: 1, borderColor: provider.border },
            (pressed || (pending !== null && pending !== provider.key)) && styles.pressed]}>
          <View style={styles.providerIcon}>{pending === provider.key ? <ActivityIndicator size="small" color={provider.label} />
            : <Image source={provider.logo} accessible={false} contentFit="contain" style={styles.providerLogo} />}</View>
          <AppText weight="bold" style={[styles.providerLabel, { color: provider.label }]}>{provider.name}로 계속하기</AppText>
        </Pressable>)}
        {error !== null ? <AppText accessibilityLiveRegion="polite" style={styles.error}>{error}</AppText> : null}
        <View style={styles.divider}>
          <View style={styles.line} />
          <AppText style={styles.dividerLabel}>또는</AppText>
          <View style={styles.line} />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="나중에 할게요" onPress={leave} style={({ pressed }) => [styles.later, pressed && styles.pressed]}>
          <AppText weight="semibold" style={styles.laterLabel}>나중에 할게요</AppText>
        </Pressable>
        <AppText style={[styles.note, keepAll]}>처음 이용하시면 약관 동의와 생년월일 확인을 진행해요.</AppText>
      </View>
    </Page>
  </AuthBackdrop>;
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: 'transparent' },
  page: { maxWidth: 480, flexGrow: 1, paddingTop: 8, paddingHorizontal: 20, gap: 24 },
  close: { alignSelf: 'flex-end', width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  brand: { flexGrow: 1, minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 20 },
  tagline: { color: authDark.onMedia, fontSize: 23, lineHeight: 33, textAlign: 'center', letterSpacing: -0.6,
    textShadowColor: '#00000099', textShadowRadius: 12, textShadowOffset: { width: 0, height: 1 } },
  actions: { gap: 12 },
  provider: { minHeight: 58, borderRadius: 9999, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 56 },
  pressed: { opacity: 0.8 },
  providerIcon: { position: 'absolute', left: 22, width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  providerLogo: { width: 22, height: 22 },
  providerLabel: { fontSize: 18, lineHeight: 26 },
  error: { color: authDark.danger, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 6 },
  line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: authDark.mediaLineStrong },
  dividerLabel: { color: authDark.onMediaMuted, fontSize: 15, lineHeight: 22 },
  later: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  laterLabel: { color: authDark.onMedia, fontSize: 17, lineHeight: 24, textDecorationLine: 'underline' },
  note: { color: authDark.onMediaMuted, fontSize: 14, lineHeight: 21, textAlign: 'center' },
});
