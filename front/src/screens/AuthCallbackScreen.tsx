import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { AppText, Button, Page } from '@/components/ui';
import { getErrorMessage } from '@/common/http/errorMessages';
import { createThemedStyles, useColors } from '@/common/theme/theme';
import { completeSocialCallback, SocialCallbackError, SocialLoginCancelledError } from '@/features/auth/socialLogin';
import { takePendingSocialLogin } from '@/features/auth/socialLoginFlow';
import { useUser } from '@/features/user/UserProvider';

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Web return point after the provider. Native results are finished by the login screen's auth session. */
export function AuthCallbackScreen(): React.JSX.Element {
  const styles = useStyles();
  const colors = useColors();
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

  return <Page contentStyle={styles.page}>
    {error === null ? <View style={styles.center}>
      <ActivityIndicator color={colors.accent} />
      <AppText accessibilityLiveRegion="polite" style={styles.message}>로그인 중이에요.</AppText>
    </View> : <View style={styles.center}>
      <AppText accessibilityLiveRegion="polite" style={styles.message}>{error}</AppText>
      <Button label="로그인 화면으로" onPress={() => router.replace('/auth/login')} />
    </View>}
  </Page>;
}

const useStyles = createThemedStyles((colors) => ({
  page: { maxWidth: 480, flexGrow: 1, justifyContent: 'center' },
  center: { alignItems: 'center', gap: 16 },
  message: { color: colors.text, fontSize: 15, lineHeight: 23, textAlign: 'center' },
}));
