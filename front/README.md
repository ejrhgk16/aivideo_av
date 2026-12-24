# Frontend

Expo / React Native 앱. 명령은 저장소 루트에서 실행한다. 기준 환경·작업 지침은 [AGENTS.md](../AGENTS.md), 코드 책임은 [아키텍처](../_docs/ARCHITECTURE.md)를 따른다.

## 환경·실행

| 파일 | 용도 |
| --- | --- |
| `.env.development` | 개발 서버의 `EXPO_PUBLIC_API_BASE_URL` |
| `.env.production` | 기본 export에 사용할 운영 API 주소, AdMob 앱 ID·광고 단위 ID |

키 목록과 형식은 `front/.env.example`에 있다. 공통 `.env`는 사용하지 않는다. 환경 파일은 Git에서 제외하며 `EXPO_PUBLIC_*`에 비밀 값을 넣지 않는다. 운영 주소는 export 전에 채운다.

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://localhost:3000
```

```powershell
npm --prefix front ci
npm --prefix front run start -- --port 8081
```

- 웹 개발 주소는 `http://localhost:8081`, API 실행·설정은 [백엔드 안내](../back/README.md)를 따른다.
- 실제 기기에서는 API 주소의 `localhost`를 개발 PC의 LAN IP로 바꾼다. Expo Go·개발 빌드는 설치된 SDK와 호환되어야 한다.
- Android: `npm --prefix front run android -- --port 8081`. iOS: macOS/Xcode에서 `npm --prefix front run ios -- --port 8081`.
- 이미지·영상 URL은 API 응답을 사용한다. `media/`는 Git에서 제외된 로컬 작업 공간이며 앱 번들·공개 자산과 별개다.
- 한국 시각 표시는 [API 시간 기준](../_docs/api/00-overview/conventions.md#시간과-공개-콘텐츠)에 맞춰 클라이언트에서 변환한다.

## 광고 보상

포인트가 모자라면 잠금 창·끝 카드의 주 버튼이 "광고 보고 {N}P 받기"가 된다(N은 `GET /me/ad-rewards`의 `rewardPoints`). 흐름과 서버 검증은 [광고 보상 API](../_docs/api/05-economy/ad-rewards.md), 광고 표시는 `src/features/economy/adRewardPlayer*.ts`가 맡는다.

| 실행 | 광고 표시 |
| --- | --- |
| Android/iOS 개발 빌드·운영 빌드 | Google Mobile Ads(`react-native-google-mobile-ads`) 보상형 광고. `serverSideVerificationOptions`에 서버가 준 `userId`·`customData`를 넘긴다 |
| Expo Go, 웹 개발 서버 | 네이티브 SDK가 없어 개발 빌드(`__DEV__`)에서만 5초 개발용 광고 화면을 보여 준다 |
| 운영 웹 | 광고 메뉴를 숨기고 "포인트 확인하기"로 포인트 화면에 보낸다 |

- 광고 SDK는 Expo Go에서 동작하지 않는다. 실제 광고를 보려면 개발 빌드가 필요하다: `npx expo prebuild` 후 `npm --prefix front run android -- --port 8081`(iOS는 macOS) 또는 EAS 개발 빌드.
- AdMob 앱 ID(`ca-app-pub-…~…`, 물결)는 `app.config.ts`가 `ADMOB_ANDROID_APP_ID`·`ADMOB_IOS_APP_ID`에서 읽어 `react-native-google-mobile-ads` 플러그인에 넣는다. 비우면 Google 샘플 앱 ID(테스트 광고만)다. 앱 ID는 네이티브 빌드(prebuild·EAS)에 들어가므로 `.env.production` 또는 EAS 빌드 환경 변수에 넣고 다시 빌드한다. 광고 단위 ID(`/`) 형식이거나, 실제 광고 단위 ID를 넣고 앱 ID를 비우면 설정 오류로 멈춘다.
- 광고 단위 ID(`ca-app-pub-…/…`, 슬래시)는 `.env.production`의 `EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID`, `EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS`에 넣는다(공개 값). 같은 값을 백엔드 `ADMOB_REWARDED_AD_UNIT_IDS`에도 넣는다. 개발 빌드(`__DEV__`)는 값이 없으면 Google 테스트 광고 단위를 쓰고, 운영 빌드에 값이 없으면 광고 메뉴를 숨긴다. Google 테스트 광고 단위는 개발 빌드에서만 쓴다.
- 광고는 서버가 보상마다 내려주는 `adUnitIds`의 현재 플랫폼 단위로 보여 주고, 그 값이 없으면 위 빌드 환경 변수 단위를 쓴다. 다른 플랫폼에만 단위가 있는 보상은 고르지 않으며, 남은 횟수가 있는 첫 보상을 고른다. 광고 단위의 보상 수량과 `reward_points`가 다르면 서버가 거절한다([백엔드 광고 보상 설정](../back/README.md#광고-보상-설정)).
- 개발 백엔드(`AD_REWARD_PROVIDER=dev`)는 광고가 끝난 뒤 완료 요청만으로 지급한다. 운영 백엔드는 AdMob SSV가 도착해야 지급하며, 앱은 완료 요청을 2초 간격으로 최대 6번 다시 보낸다.

## EAS 빌드

프로필은 `eas.json`에 있다. 네이티브 폴더는 커밋하지 않고 EAS가 `app.json`·`app.config.ts`로 만든다.

| 프로필 | 결과 | EAS 환경 |
| --- | --- | --- |
| `development` | 디버그 빌드(Android APK, iOS ad hoc). 개발 서버(Metro)에 연결해야 화면이 뜬다. `expo-dev-client`가 없어 `developmentClient`는 켜지 않았다 | `development` |
| `preview` | 링크로 설치하는 내부 베타(Android APK, iOS ad hoc은 등록한 기기만) | `preview` |
| `production` | 스토어용(Android AAB, iOS TestFlight·App Store). 빌드 번호는 EAS가 관리하고 자동으로 올린다 | `production` |

1. `front/`에서 `npx eas-cli@latest login`, `npx eas-cli@latest init`을 실행한다. 생성된 `extra.eas.projectId`는 `app.json`에 둔다.
2. EAS 환경마다 `.env.example`의 키를 등록한다(`npx eas-cli@latest env:create` 또는 Expo 대시보드). 로컬 `.env.*`는 클라우드 빌드에 올라가지 않는다. AdMob 앱 ID를 secret으로 등록하면 eas-cli가 읽지 못해 설정 오류가 날 수 있으므로 plaintext 또는 sensitive로 둔다.
3. 빌드한다.

```powershell
npx eas-cli@latest build --profile preview --platform android
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest submit --profile production --platform ios
```

- TestFlight에는 `production` 빌드만 올릴 수 있다. `preview`의 iOS 빌드는 ad hoc이라 올릴 수 없다.
- `preview`·`production`은 `__DEV__`가 아니므로 광고 단위 ID가 없으면 광고 메뉴를 숨긴다. 실제 광고 단위로 시험할 때는 AdMob 콘솔에 시험 기기를 먼저 등록한다. 등록하지 않은 기기에서 직접 광고를 반복해 보면 무효 트래픽이 될 수 있다.
- AdMob 앱 ID를 비운 `production` 빌드도 Google 샘플 ID로 성공하므로 스토어 제출 전에 등록 여부를 확인한다.

## 인증 시안 소스

`auth-prototype/`은 `ai/app-auth`의 `0f10df4c180a8b613cb4dd07d3d85d616e2d3ea7` 커밋에서 `front/`를 복사한 별도 프로젝트다. 원본의 실행 안내(`README.md`)와 에이전트 지침(`CLAUDE.md`)은 복사하지 않았다. 현재 `front/`와 자동으로 동기화되지 않는다.

의존성 설치는 `npm --prefix auth-prototype ci`, 검증은 `npm --prefix auth-prototype run typecheck`와 `npm --prefix auth-prototype run test`를 사용한다. 환경 파일은 복사되지 않으므로 위 환경 설정을 별도로 적용한다.

시안을 실행하려면 기존 프론트 서버를 먼저 종료한 뒤 `npm --prefix auth-prototype run start -- --port 8081`을 실행하고 `http://localhost:8081/auth/login` 또는 `/auth/signup`을 연다. 인증 화면은 시안이며 실제 인증 연동을 의미하지 않는다.

현재 `front/`의 인증 진입점은 `/auth/login` 하나다. 계정 화면의 '로그인하고 시작하기' 버튼과 세션 만료 안내에서 이동한다. 별도 회원가입 버튼·경로는 없다. Google·카카오·네이버 버튼은 [소셜 로그인 API](../_docs/api/01-identity/social-login.md)로 실제 로그인한다. 처음 로그인한 사용자는 첫 이용 설정(`/auth/onboarding`)에서 필수 약관 동의와 생년월일을 저장하고(`POST /me/onboarding`), 이미 마친 사용자는 홈으로 간다. 웹은 제공자 화면으로 이동했다가 `/auth/callback`에서 마치며, 네이티브는 `expo-web-browser` 인증 세션을 쓴다. 백엔드에 제공자 키가 없으면 개발 서버의 가짜 제공자 화면에서 테스트 사용자 ID로 로그인한다. 보호자 동의 요청은 아직 시안이다. 예전 `/login` 링크를 열면 URL의 로그인 정보는 전달하지 않고 `/auth/login`으로 이동한다.

네이티브 기기에서 테스트하려면 `EXPO_PUBLIC_API_BASE_URL`의 `{주소}/auth/social/callback`이 백엔드 `SOCIAL_REDIRECT_URIS`에 있어야 하고, Expo Go는 `exp://.../--/auth/callback` 형태의 주소를 백엔드 `SOCIAL_NATIVE_RETURN_URI`에 넣어야 한다. 자세한 설정은 [백엔드 소셜 로그인 설정](../back/README.md#소셜-로그인-설정)을 따른다.

## 전역 상태

- 루트의 단일 `UserProvider`가 사용자·포인트·Access/세션·재생 설정(`subtitlesEnabled`, `preferredSubtitleLanguage`, `autoplayNext`)을 소유한다. 자막 표시와 선호 언어는 메모리 상태로 로그인·화면 전환 뒤에도 유지하며 Provider가 새로 만들어지면 각각 `true`와 `'ko'`로 시작한다. `SafeAreaProvider`도 루트에 하나만 두며 세션 변경 시 내비게이션을 재마운트하지 않는다.
- 화면 모드(라이트 흰색·다크 먹색) 선택값 `'system' | 'light' | 'dark'`(기본 `'system'`)는 루트의 `ThemeProvider`(`common/theme/ThemeProvider.tsx`)가 소유하며 `UserProvider`·세션과 무관하다. 헤더의 해/달 버튼은 지금 보이는 모드의 반대를 골라 저장한다. 저장 위치는 키 `theme.preference`로 네이티브 SecureStore, 웹 localStorage(`common/storage/themePreferenceStorage*.ts`)이며, 첫 렌더 전에 동기로 읽어 기기 모드가 잠깐 비치지 않는다. 읽기·쓰기에 실패하면 기기 모드로 시작하거나 이번 실행 동안만 선택을 유지한다. `common/theme/theme.ts`의 `useColors`·`createThemedStyles`·`useColorSchemeName`은 선택값이 `'system'`이면 `useColorScheme()`을, 아니면 선택값을 쓰며 StatusBar도 같은 값을 따른다. Provider 밖에서는 기기 모드를 따른다.
- 소셜 로그인은 `UserProvider`의 `socialLogin`이 기존 로그인과 같은 세션 큐로 토큰을 저장·반영한다. 로그인 중 표시와 오류 문구는 `AuthLoginScreen`·`AuthCallbackScreen` 로컬 상태다. 웹은 제공자 화면을 다녀오는 동안 진행 중인 시도(제공자·state·PKCE verifier·redirect URI)를 sessionStorage 키 `auth.socialPending`에 두고, `/auth/callback`에서 한 번 읽고 바로 지운다. 네이티브는 이 값을 메모리에만 둔다.
- 첫 이용 설정은 `POST /me/onboarding`으로 저장한다. 보호자 동의 요청 버튼은 `POST /me/guardian-consent/request`를 호출하며, 서버가 `PENDING`을 반환하면 대기 상태를 표시한다. 요청 자체로 동의를 승인하지 않는다.
- 잠긴 유료 회차와 광고 보상 화면에서는 `usePaidAccess`가 현재 계정의 `GET /me` 응답을 확인한다. `onboardingRequired`이면 첫 이용 설정으로 안내하고, `guardianConsent.required`이면 구매·광고 대신 동의 안내를 표시한다. 대기 중에는 동의 상태를 다시 확인할 수 있다. 상태를 읽지 못해도 무료 회차와 이미 연 회차는 계속 재생할 수 있다.
- 저장 여부·현재 영상의 진행률 tracker·저장/시청 목록은 해당 화면에서 관리한다. 보관함의 저장 취소 알림과 되돌리기 대상은 `LibraryScreen` 로컬 상태이며 탭·계정·세션이 바뀌거나 화면을 벗어나면 버린다. feature의 API 호출은 `common/http/api.ts`를 통해 `features/user/sessionClient.ts`를 사용한다.
- 포인트 잔액은 `UserProvider`가 소유한다. 로그인·refresh·구매 응답 외에 포인트 화면 진입 시 `GET /me/points`로, 광고 보상 완료 시 완료 응답의 `availablePoints`로 갱신한다. 잠금 창을 닫으면 진행 중이던 구매·보상 확인 요청이 끝난 뒤 같은 계정의 잔액을 다시 조회한다. 광고 보상 목록·남은 횟수·진행 단계(준비·시청·확인)와 개발용 광고 화면의 남은 초는 `useAdReward`를 쓰는 화면(포인트 화면, 잠금 창, 회차 끝 카드)의 로컬 상태이며 계정·세션이 바뀌면 진행 중인 흐름을 버린다. 결제 충전은 "준비 중"으로만 표시하며 상태가 없다.
- 관리자 지표용 설치 ID(무작위 UUID v4)는 `features/analytics/installId.ts`가 소유하며 키 `analytics.installId`로 네이티브 SecureStore, 웹 localStorage(`common/storage/installIdStorage*.ts`)에 둔다. 로그인·로그아웃과 무관하고, 저장에 실패하면 이번 실행 동안만 쓴다. 분석 이벤트 전송 큐는 앱 전체에 하나(`analyticsQueue()`)이며 메모리에만 있어 앱이 종료되면 보내지 못한 이벤트는 사라진다(기기 저장은 3단계). 재생 세션 ID와 시청 시간·도달 위치 tracker는 본편 재생 화면 로컬 상태다. 계약은 [분석 이벤트 수집](../_docs/api/06-analytics/events.md)을 따른다.
- Access는 메모리, 네이티브 Refresh는 SecureStore, 웹 Refresh는 서버의 HttpOnly 쿠키에 둔다. 인증·복원·만료는 [인증 계약](../_docs/api/00-overview/authentication.md)·[오류 정의](../_docs/api/00-overview/error-code.md), 재생은 [재생 계약](../_docs/api/04-playback/README.md)을 따른다.
- 세션 복원이 네트워크 오류나 서버 장애로 실패하면 앱이 다시 활성화될 때 재시도한다. 웹은 온라인 전환 시에도 재시도하고, 앱이 열린 동안에는 재시도 간격을 5초에서 최대 60초까지 늘린다. 웹 로그아웃은 성공 응답이나 401을 받으면 완료한다. 통신 오류와 408·429·5xx는 재시도하고, 그 밖의 4xx는 자동 복원을 막은 채 직접 다시 로그인할 수 있게 한다.
- 웹은 API 주소별 로그아웃 대기 표시를 localStorage에 보관한다. 여기에 쓸 수 없으면 같은 사이트의 쿠키를 사용하고, 둘 다 사용할 수 없는 브라우저에서는 새로고침 후 다시 로그인해야 한다.

## 검증

```powershell
npm --prefix front run typecheck
npm --prefix front run test
npm --prefix front run test -- tests/unit/searchScreen.test.tsx
npm --prefix front run test -- tests/unit/api.test.ts tests/unit/session.test.ts
npm --prefix front run export
```

- 무인자 test는 `tests/`의 모든 `.test.ts`·`.test.tsx`를 실행한다. 선택 경로는 `front/` 기준이며 여러 파일·중복 제거를 지원한다. Jest 옵션 전달은 지원하지 않는다.
- API·순수 함수는 Jest, 화면·컴포넌트·훅은 React Native Testing Library로 검사한다. 작성 규약은 [Jest 스킬](../.agents/skills/javascript-typescript-jest/SKILL.md)·[RNTL 스킬](../.agents/skills/react-native-testing/SKILL.md)을 따른다.
- export는 Android/iOS/Web 번들·자산을 생성한다. 기기 빌드·앱스토어 제출은 별도다.
- GitHub Actions(`.github/workflows/ci.yml`)의 `front` job이 Node 24에서 `npm ci` → typecheck → test를 실행한다.

| 파일 | 테스트 책임 |
| --- | --- |
| `scripts/test-front.cjs` | 정렬된 테스트 탐색·경로 선택, watch 없이 단일 worker 실행 |
| `jest.config.cjs` | Expo transform(`@react-native/jest-preset`의 Flow 타입 파일만 `@react-native/babel-preset`으로 변환), 탐색 범위, 소스 alias, setup 연결 |
| `tests/setup.ts`, `tests/support/` | 네이티브 경계 mock·결정적 테스트 지원, RNTL import에 필요한 Node text/immediate 전역, cleanup |

Harness의 작업별 검사와 최종 전체 검증은 [플랜 규칙](../_docs/plans/README.md#finish-검증)을 따른다.
