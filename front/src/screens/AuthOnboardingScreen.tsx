import { useCallback, useRef, useState } from 'react';
import { BackHandler, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { AppText, Button, Icon, Page } from '@/components/ui';
import { AuthNotice, AuthStatus, keepAll } from '@/components/authUi';
import { typography } from '@/common/theme/tokens';
import { createThemedStyles, useColors } from '@/common/theme/theme';
import { getErrorMessage } from '@/common/http/errorMessages';
import { checkBirthDate, GUARDIAN_CONSENT_AGE, kstToday } from '@/features/auth/authAge';
import { completeOnboarding } from '@/features/auth/onboarding';
import { requestGuardianConsent, type GuardianConsent } from '@/features/user/guardianConsent';
import { useUser } from '@/features/user/UserProvider';

type ConsentKey = 'terms' | 'privacy';
type Consent = { key: ConsentKey; label: string; body: string[] };

const consents: Consent[] = [
  { key: 'terms', label: '이용약관', body: [
    '확정 전 약관이에요. 출시 전 법률 검토 후 바뀌어요.',
    '이 서비스는 AI로 생성한 영상과 음성이 포함된 드라마를 제공해요.',
  ] },
  { key: 'privacy', label: '개인정보 수집·이용', body: [
    '확정 전 문서예요. 출시 전 법률 검토 후 바뀌어요.',
    '수집 항목: 생년월일, 기기 정보(확정 전)',
    '이용 목적: 만 나이 확인, 연령별 시청 제한, 보호자 동의 필요 여부 확인',
    '보유 기간: 법률 검토 후 정해요.',
    '동의하지 않을 수 있지만, 그러면 서비스를 시작할 수 없어요.',
  ] },
];

const nowAvailable = ['무료 회차 보기', '찜하기', '시청 기록 저장'];
const afterConsent = ['포인트 충전', '포인트로 회차 열기', '광고 보고 포인트 받기'];

function CheckRow({ label, checked, onPress, strong }: { label: string; checked: boolean; onPress: () => void; strong?: boolean }): React.JSX.Element {
  const styles = useStyles();
  const colors = useColors();
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} aria-checked={checked} onPress={onPress} style={styles.checkRow}>
    <View style={[styles.box, checked && styles.boxChecked]}>{checked ? <Icon name="check" size={18} color={colors.background} /> : null}</View>
    <AppText weight={strong ? 'semibold' : 'regular'} style={styles.checkLabel}>{label}</AppText>
  </Pressable>;
}

export function AuthOnboardingScreen(): React.JSX.Element {
  const { sessionVersion } = useUser();
  return <OnboardingForm key={sessionVersion} />;
}

function OnboardingForm(): React.JSX.Element {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [agreed, setAgreed] = useState<Record<ConsentKey, boolean>>({ terms: false, privacy: false });
  const [viewing, setViewing] = useState<Consent | null>(null);
  const [birth, setBirth] = useState({ year: '', month: '', day: '' });
  const [attempted, setAttempted] = useState(false);
  const [consent, setConsent] = useState<GuardianConsent | null>(null);
  const [requesting, setRequesting] = useState(false);
  const requestInFlight = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const monthInput = useRef<TextInput>(null);
  const dayInput = useRef<TextInput>(null);

  const allAgreed = agreed.terms && agreed.privacy;
  const check = checkBirthDate(birth.year, birth.month, birth.day, kstToday(new Date()));
  const birthFilled = birth.year.length === 4 && birth.month.length === 2 && birth.day.length === 2;
  const error = attempted && !check.ok ? check.error : null;
  const age = check.ok ? check.age : 0;
  const needsConsent = consent?.required ?? (age < GUARDIAN_CONSENT_AGE);
  const guardianRequested = consent?.status === 'PENDING';
  const start = () => router.replace('/');

  const setPart = (part: keyof typeof birth, value: string, length: number, next?: TextInput | null) => {
    const digits = value.replace(/\D/g, '').slice(0, length);
    setBirth((previous) => ({ ...previous, [part]: digits }));
    if (digits.length === length) next?.focus();
  };
  const submitBirth = async () => {
    setAttempted(true);
    if (!check.ok || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await completeOnboarding(`${birth.year}-${birth.month}-${birth.day}`);
      setConsent(result.guardianConsent);
      setStep(3);
    } catch (reason) {
      setSubmitError(getErrorMessage(reason));
    } finally {
      setSubmitting(false);
    }
  };

  const requestConsent = async () => {
    if (requestInFlight.current || guardianRequested) return;
    requestInFlight.current = true;
    setRequesting(true);
    setSubmitError(null);
    try {
      setConsent(await requestGuardianConsent());
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    } finally {
      requestInFlight.current = false;
      setRequesting(false);
    }
  };

  useFocusEffect(useCallback(() => {
    if (step !== 2) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setStep(1); return true; });
    return () => subscription.remove();
  }, [step]));

  const title = step === 1 ? '약관에 동의해 주세요' : step === 2 ? '생년월일을 입력해 주세요'
    : needsConsent ? '보호자 동의가 필요해요' : '시작할 준비가 됐어요';
  const description = step === 1 ? '처음 이용하시는 분은 필수 약관 2개에 모두 동의해 주세요.'
    : step === 2 ? '만 나이로 볼 수 있는 작품을 정해요. 나중에 바꾸기 어려우니 정확히 입력해 주세요.'
      : needsConsent ? `만 ${GUARDIAN_CONSENT_AGE}세 미만은 보호자가 동의해야 모든 기능을 쓸 수 있어요. 동의 전에도 무료 회차는 볼 수 있어요.`
        : `만 ${age}세로 확인했어요. 나이에 맞는 작품을 보여 드려요.`;

  return <Page contentStyle={styles.page}>
    <Stack.Screen options={{ gestureEnabled: step === 1 }} />
    <View style={styles.top}>
      {step < 3 ? <Pressable accessibilityRole="button" accessibilityLabel="이전" onPress={() => {
        if (step === 2) setStep(1);
        else if (router.canGoBack()) router.back();
        else router.replace('/auth/login');
      }} style={styles.back}>
        <Icon name="arrow-left" size={22} />
        <AppText weight="semibold" style={styles.backLabel}>이전</AppText>
      </Pressable> : <View />}
      <AppText weight="medium" accessibilityLabel={`3단계 중 ${step}단계`} style={styles.stepText}>{step}/3</AppText>
    </View>
    <View style={styles.progress}>
      {[1, 2, 3].map((item) => <View key={item} style={[styles.segment, item <= step && styles.segmentDone]} />)}
    </View>
    <View style={styles.heading}>
      <AppText weight="bold" accessibilityRole="header" style={[styles.title, keepAll]}>{title}</AppText>
      <AppText style={[styles.description, keepAll]}>{description}</AppText>
    </View>

    {step === 1 ? <View style={styles.section}>
      <View style={styles.card}>
        <CheckRow label="전체 동의" strong checked={allAgreed} onPress={() => setAgreed({ terms: !allAgreed, privacy: !allAgreed })} />
        <View style={styles.divider} />
        {consents.map((item) => <View key={item.key} style={styles.consentRow}>
          <View style={styles.consentLabel}>
            <CheckRow label={`${item.label} (필수)`} checked={agreed[item.key]}
              onPress={() => setAgreed((previous) => ({ ...previous, [item.key]: !previous[item.key] }))} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`${item.label} 보기`} onPress={() => setViewing(item)} style={styles.view}>
            <AppText style={styles.viewLabel}>보기</AppText>
          </Pressable>
        </View>)}
      </View>
      <Button size="large" label="다음" disabled={!allAgreed} onPress={() => setStep(2)} />
    </View> : null}

    {step === 2 ? <View style={styles.section}>
      <View style={styles.birthRow}>
        {([
          { part: 'year', label: '출생 연도', unit: '년', placeholder: 'YYYY', length: 4, next: monthInput },
          { part: 'month', label: '출생 월', unit: '월', placeholder: 'MM', length: 2, next: dayInput },
          { part: 'day', label: '출생 일', unit: '일', placeholder: 'DD', length: 2 },
        ] as const).map((field) => <View key={field.part} style={[styles.birthField, field.part === 'year' && styles.birthYear]}>
          <TextInput ref={field.part === 'month' ? monthInput : field.part === 'day' ? dayInput : undefined}
            accessibilityLabel={field.label} value={birth[field.part]} placeholder={field.placeholder} placeholderTextColor={colors.muted}
            keyboardType="number-pad" maxLength={field.length}
            returnKeyType={field.part === 'day' ? 'done' : 'next'} blurOnSubmit={field.part === 'day'}
            onChangeText={(value) => setPart(field.part, value, field.length, 'next' in field ? field.next.current : null)}
            onSubmitEditing={() => 'next' in field ? field.next.current?.focus() : void submitBirth()}
            style={[styles.input, error && styles.inputError]} />
          <AppText style={styles.unit}>{field.unit}</AppText>
        </View>)}
      </View>
      <AppText accessibilityLiveRegion="polite" style={[error ?? submitError ? styles.error : styles.hint, keepAll]}>
        {error ?? submitError ?? (check.ok ? `${birth.year}년 ${Number(birth.month)}월 ${Number(birth.day)}일로 입력했어요. 다음을 누르면 바꾸기 어려워요.`
          : '예: 2008년 5월 12일 → 2008 / 5 / 12')}
      </AppText>
      <Button size="large" label="다음" disabled={!birthFilled || submitting} onPress={() => void submitBirth()} />
    </View> : null}

    {step === 3 && !needsConsent ? <View style={styles.section}>
      <View style={styles.doneIcon}><Icon name="check" size={30} color={colors.background} /></View>
      <Button size="large" label="시작하기" onPress={start} />
    </View> : null}

    {step === 3 && needsConsent ? <View style={styles.section}>
      <View style={styles.card}>
        <AppText weight="semibold" style={styles.listTitle}>지금 할 수 있어요</AppText>
        {nowAvailable.map((item) => <View key={item} style={styles.listRow}>
          <Icon name="check" size={16} color={colors.accent} /><AppText style={styles.listText}>{item}</AppText>
        </View>)}
        <View style={styles.divider} />
        <AppText weight="semibold" style={styles.listTitle}>보호자 동의 후 열려요</AppText>
        {afterConsent.map((item) => <View key={item} style={styles.listRow}>
          <Icon name="lock" size={16} color={colors.muted} /><AppText style={[styles.listText, styles.locked]}>{item}</AppText>
        </View>)}
        <AppText style={styles.small}>보호자 동의 전에는 맞춤형 광고를 보여주지 않아요.</AppText>
      </View>
      {guardianRequested ? <AuthStatus icon="clock" title="보호자 동의를 기다리고 있어요"
        description="동의 요청을 접수했어요. 기다리는 동안 무료 회차를 볼 수 있어요." />
        : <Button size="large" label="보호자 동의 요청하기" disabled={requesting} onPress={requestConsent} />}
      {submitError && <AppText accessibilityRole="alert" style={styles.error}>{submitError}</AppText>}
      <Button size="large" label="무료 시청으로 시작하기" variant={guardianRequested ? 'primary' : 'secondary'} onPress={start} />
    </View> : null}

    <View style={styles.footer}>
      <AuthNotice text="약관은 확정 전 문서예요." />
    </View>

    <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <AppText weight="bold" accessibilityRole="header" style={styles.sheetTitle}>{viewing?.label}</AppText>
          {viewing?.body.map((line) => <AppText key={line} style={styles.sheetBody}>{line}</AppText>)}
          <Button size="large" label="닫기" variant="secondary" onPress={() => setViewing(null)} style={styles.sheetClose} />
        </View>
      </View>
    </Modal>
  </Page>;
}

const useStyles = createThemedStyles((colors) => ({
  page: { maxWidth: 480, paddingTop: 8, gap: 22 },
  top: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 },
  backLabel: { fontSize: 17, lineHeight: 24 },
  stepText: { color: colors.muted, fontSize: 15 },
  progress: { flexDirection: 'row', gap: 6, marginTop: -14 },
  segment: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.elevated },
  segmentDone: { backgroundColor: colors.accent },
  heading: { gap: 10 },
  title: { fontSize: 27, lineHeight: 36, letterSpacing: -0.7 },
  description: { color: colors.muted, fontSize: 17, lineHeight: 26 },
  section: { gap: 16 },
  card: { borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 18, paddingVertical: 8 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: 6 },
  checkRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  boxChecked: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkLabel: { flexShrink: 1, fontSize: 17, lineHeight: 25 },
  consentRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  consentLabel: { flex: 1 },
  view: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' },
  viewLabel: { color: colors.muted, fontSize: 16, textDecorationLine: 'underline' },
  birthRow: { flexDirection: 'row', gap: 10 },
  birthField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  birthYear: { flex: 1.5 },
  input: { flex: 1, minWidth: 0, minHeight: 60, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    color: colors.text, fontFamily: typography.semibold, fontSize: 22, textAlign: 'center', paddingHorizontal: 8 },
  inputError: { borderColor: colors.danger },
  unit: { color: colors.muted, fontSize: 17 },
  hint: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  error: { color: colors.danger, fontSize: 15, lineHeight: 22 },
  doneIcon: { alignSelf: 'center', width: 64, height: 64, borderRadius: 32, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginVertical: 12 },
  listTitle: { fontSize: 16, marginTop: 8, marginBottom: 2 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  listText: { fontSize: 17 },
  locked: { color: colors.muted },
  small: { color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: 6, marginBottom: 6 },
  footer: { gap: 6 },
  backdrop: { flex: 1, padding: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop },
  sheet: { width: '100%', maxWidth: 420, gap: 10, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: 22 },
  sheetTitle: { fontSize: 22, lineHeight: 30 },
  sheetBody: { color: colors.text, fontSize: 16, lineHeight: 25 },
  sheetClose: { marginTop: 8 },
}));
