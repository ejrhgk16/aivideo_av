// peeka 디자인 토큰. 색은 흰 바탕·회색 칸·보라 선택 하나의 규칙을 따른다(노랑은 P 동전 아이콘에만).
// 화면 코드는 색 값을 직접 적지 않고 theme.ts의 useColors·createThemedStyles로 지금 모드의 색을 받는다.

const light = {
  background: '#FFFFFF',
  surface: '#F4F4F5', // 칸·칩 바탕
  elevated: '#F4F4F5', // 눌린 칸·보조 버튼·그림 자리
  text: '#111111',
  muted: '#6B7280',
  // 보라는 고른 장르 칩 하나·고른 아래 탭·주 버튼에만 쓴다. 그 밖의 고른 상태는 글자색(굵게·밑줄)이다.
  accent: '#6A3FD0',
  onAccent: '#FFFFFF',
  border: '#E5E7EB', // 구분선
  borderStrong: '#D4D4D8', // 누를 수 있는 것의 테두리. 구분선보다 한 단계 진해 잠긴 회차 칸 같은 테두리만 있는 칸이 보인다.
  danger: '#C4314B',
  warn: '#FADADF', // 주의 띠 바탕
  rank: '#111111', // 순위 숫자
  strip: '#F4F4F5', // 병아리 띠
  lavender: '#D0B3FB', // 로고 마스코트 그림 바탕에만
  coin: '#FFC93C', // 포인트 P 동전 아이콘에만
  onCoin: '#3D2400',
  // 영상 위·영상 주변. 재생 화면 바탕은 두 모드 모두 검정.
  night: '#000000',
  onMedia: '#FFFFFF',
  onMediaMuted: '#DDD3F0',
  mediaBack: '#000000B8', // 그림 위 글자 받침(검정 72%)
  mediaFill: '#FFFFFF1F',
  mediaLine: '#FFFFFF1F',
  mediaLineStrong: '#FFFFFF3D',
  mediaTrack: '#FFFFFF52',
  mediaScrim: '#0000007A', // 재생 버튼 바탕 등 영상 위의 검정 막
  mediaShadow: '#000000',
  backdrop: '#000000B3', // 떠 있는 창 뒤 가림막
};

export type Palette = { [K in keyof typeof light]: string };

const dark: Palette = {
  background: '#121214',
  surface: '#1C1C1E',
  elevated: '#1C1C1E',
  text: '#F5F5F7',
  muted: '#9CA3AF',
  accent: '#D0B3FB',
  onAccent: '#1B1030',
  border: '#27272A',
  borderStrong: '#3F3F46',
  danger: '#FF9FB0',
  warn: '#3A2028',
  rank: '#F5F5F7',
  strip: '#1C1C1E',
  lavender: '#D0B3FB',
  coin: '#FFC93C',
  onCoin: '#3D2400',
  night: '#000000',
  onMedia: '#FFFFFF',
  onMediaMuted: '#D6D5DB',
  mediaBack: '#000000B8',
  mediaFill: '#FFFFFF1F',
  mediaLine: '#FFFFFF1F',
  mediaLineStrong: '#FFFFFF3D',
  mediaTrack: '#FFFFFF52',
  mediaScrim: '#0000007A',
  mediaShadow: '#000000',
  backdrop: '#000000B3',
};

export const palettes: Record<'light' | 'dark', Palette> = { light, dark };

export const typography = {
  regular: 'Pretendard-Regular',
  medium: 'Pretendard-Medium',
  semibold: 'Pretendard-SemiBold',
  bold: 'Pretendard-Bold',
  // 로고 글자와 순위 숫자에만 쓴다.
  extrabold: 'Pretendard-ExtraBold',
} as const;

/** 글자 크기 일곱 단계(32·24·18·16·14·12·11)와 줄 높이. 자간은 AppText가 크기의 -0.02em으로 채운다. */
export const textSizes = {
  heading32: { fontSize: 32, lineHeight: 48 },
  heading24: { fontSize: 24, lineHeight: 36 },
  body18: { fontSize: 18, lineHeight: 27 },
  body16: { fontSize: 16, lineHeight: 24 },
  label14: { fontSize: 14, lineHeight: 21 },
  caption12: { fontSize: 12, lineHeight: 18 },
  badge11: { fontSize: 11, lineHeight: 15 },
} as const;

/** 간격은 8·12·16·24·40, 아이콘과 글자 사이 같은 작은 틈에만 4. */
export const spacing = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 24, xl: 40 } as const;

/** 포스터·썸네일 sm, 카드·칸 md, 창 lg, 버튼·메뉴·검색칸 pill, 배지 xs. */
export const radius = { xs: 3, sm: 4, md: 8, lg: 16, pill: 9999 } as const;
