import Feather from '@expo/vector-icons/Feather';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { typography } from '@/common/theme/tokens';
import { useColors } from '@/common/theme/theme';

const tabs = [
  { name: 'index', label: '홈', icon: 'home' },
  { name: 'recommend', label: '빼꼼', icon: 'film' },
  { name: 'search', label: '찾기', icon: 'search' },
  { name: 'library', label: '보관함', icon: 'bookmark' },
  { name: 'account', label: '내 정보', icon: 'user' },
] as const;

export default function TabLayout() {
  const colors = useColors();
  return <NativeTabs backgroundColor={colors.background} tintColor={colors.accent}
    iconColor={{ default: colors.muted, selected: colors.accent }}
    labelStyle={{ default: { fontFamily: typography.medium, fontSize: 11, color: colors.muted }, selected: { color: colors.accent } }}
    disableTransparentOnScrollEdge labelVisibilityMode="labeled">
    {/* 빼꼼(recommend)만 전체 화면 영상이라 하단 자동 여백을 끄고, 나머지 스크롤 탭은 탭바 하단 여백을 유지한다. */}
    {tabs.map(tab => <NativeTabs.Trigger name={tab.name} key={tab.name} disableAutomaticContentInsets={tab.name === 'recommend'}>
      <NativeTabs.Trigger.Icon src={<NativeTabs.Trigger.VectorIcon family={Feather} name={tab.icon} />} />
      <NativeTabs.Trigger.Label>{tab.label}</NativeTabs.Trigger.Label>
    </NativeTabs.Trigger>)}
  </NativeTabs>;
}
