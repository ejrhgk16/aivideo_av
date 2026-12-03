import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { AppText, Button, Page } from '@/components/ui';
import { AuthBackdrop, AuthWordmark, authDark, keepAll } from '@/components/authUi';
import { getErrorMessage } from '@/common/http/errorMessages';
import { completeSocialCallback, SocialCallbackError, SocialLoginCancelledError } from '@/features/auth/socialLogin';
import { takePendingSocialLogin } from '@/features/auth/socialLoginFlow';
import { useUser } from '@/features/user/UserProvider';

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Web return point after the provider. Native results are finished by the login screen's auth session. */
export function AuthCallbackScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string; state?: string; error?: string }>();
  const { socialLogin } = useUser();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const pending = takePendingSocialLogin();
    if (pending === null) {
      // Native: the login screen's auth session owns the result; leave this deep-link screen.
      if (Platform.OS !== 'web') {
        if (router.canGoBack()) router.back();
        else router.replace('/auth/login');
      } else {
        setError('로그인 요청을 찾지 못했어요. 다시 시도해 주세요.');
      }
      return;
    }
    let active = true;
    completeSocialCallback(pending, { code: first(params.code), state: first(params.state), error: first(params.error) }, socialLogin)
      .then((response) => {
        if (active) router.replace(response.onboardingRequired ? '/auth/onboarding' : '/');
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(reason instanceof SocialLoginCancelledError ? '로그인을 취소했어요.'
          : reason instanceof SocialCallbackError ? '로그인 요청이 맞지 않아요. 다시 시도해 주세요.'
            : getErrorMessage(reason));
      });
    return () => { active = false; };
  }, [params.code, params.error, params.state, router, socialLogin]);

  return <AuthBackdrop posters={[]}>
    <Page style={styles.transparent} contentStyle={styles.page}>
      <AuthWordmark />
      {error === null ? <View style={styles.center}>
        <ActivityIndicator size="large" color={authDark.lavender} />
        <AppText weight="semibold" accessibilityLiveRegion="polite" style={[styles.message, keepAll]}>로그인 중이에요.</AppText>
      </View> : <View style={styles.center}>
        <AppText weight="semibold" accessibilityLiveRegion="polite" style={[styles.message, keepAll]}>{error}</AppText>
        <Button label="로그인 화면으로" size="large" onPress={() => router.replace('/auth/login')} style={styles.retry} />
      </View>}
    </Page>
  </AuthBackdrop>;
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: 'transparent' },
  page: { maxWidth: 480, flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20, gap: 40 },
  center: { alignItems: 'center', gap: 20 },
  message: { color: authDark.onMedia, fontSize: 18, lineHeight: 27, textAlign: 'center' },
  retry: { alignSelf: 'stretch' },
});
