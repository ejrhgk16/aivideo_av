import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { AppText, Button, LoadingState } from '@/components/ui';
import type { usePaidAccess } from '@/features/user/paidAccess';

export function PaidAccessNotice({ access, onOnboarding }: {
  access: ReturnType<typeof usePaidAccess>;
  onOnboarding?: () => void;
}) {
  const router = useRouter();
  if (access.status === 'allowed') return null;
  if (access.status === 'loading') return <LoadingState compact />;
  if (access.status === 'onboarding') return <View>
    <AppText accessibilityRole="alert">첫 이용 설정이 필요해요.</AppText>
    <Button label="첫 이용 설정하기" onPress={onOnboarding ?? (() => router.push('/auth/onboarding'))} />
  </View>;
  if (access.status === 'error') return <View>
    <AppText accessibilityRole="alert">{access.errorMessage ?? '이용 상태를 확인하지 못했어요.'}</AppText>
    <Button label="다시 확인하기" onPress={access.retry} />
  </View>;
  const pending = access.guardianStatus === 'PENDING';
  return <View>
    <AppText accessibilityRole="alert">보호자 동의가 필요해요.</AppText>
    {pending && <AppText>보호자 동의를 기다리고 있어요.</AppText>}
    {access.errorMessage && <AppText accessibilityRole="alert">{access.errorMessage}</AppText>}
    <Button label={pending ? '동의 상태 확인' : '보호자 동의 요청하기'} disabled={access.requesting}
      onPress={pending ? access.retry : access.requestConsent} />
  </View>;
}
