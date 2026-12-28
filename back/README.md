# Backend

NestJS API와 MySQL. 명령은 저장소 루트에서 실행한다. 기준 환경·작업 지침은 [AGENTS.md](../AGENTS.md), 구조는 [아키텍처](../_docs/ARCHITECTURE.md), 요청·응답은 [API 문서](../_docs/api/README.md)를 따른다.

## 환경·실행

```powershell
npm --prefix back ci
npm --prefix back run start:dev
```

개발 API는 `http://localhost:3000`이다. `.env.development`·`.env.production`을 분리하고 공통 `.env`는 사용하지 않는다. 환경 파일·자격 증명은 Git과 로그에 남기지 않는다.

| 설정 | 기준 |
| --- | --- |
| `NODE_ENV` | 실행 전에 지정. `development`·`test`·`production`만 허용. **미지정은 `production`**(`.env.production`을 읽고 개발 전용 기능 꺼짐·Secure 쿠키). 파일 내부 값만으로 읽을 파일이 선택되지는 않음. 판단은 `src/common/runtimeEnv.ts` 한 곳([실행 환경 규칙](../_docs/api/00-overview/conventions.md#실행-환경node_env)) |
| `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_DATABASE` | 대상 MySQL 연결 |
| `DB_SYNCHRONIZE` | 로컬 개발만 `true` 허용·기본값. 마이그레이션 리허설·운영은 `false` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WEB_CORS_ORIGINS` | 운영 값 입력. 키 생성·교체와 쿠키·origin 조건은 [인증 문서](../_docs/api/00-overview/authentication.md) 참고 |
| `AWS_REGION`, `S3_BUCKET` | 이미지 URL·영상/자막 서명 설정. 운영에도 필수이며 없으면 재생 API가 503. S3 호환 저장소(Railway Bucket 등)는 선택 변수 `AWS_ENDPOINT_URL`과 `S3_PUBLIC_BASE_URL`(예: `https://{API 도메인}/media/images`)을 함께 설정 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | 액세스 키 사용 시 해당 환경 파일에 설정. 비우면 SDK 기본 자격 증명 체인(IAM 역할 등) 사용. 자격 증명은 대상 버킷 영상·자막 키에 `s3:GetObject`가 필요 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google 로그인. 비우면 개발 환경에서는 가짜 제공자. [소셜 로그인 설정](#소셜-로그인-설정) |
| `KAKAO_REST_API_KEY`, `KAKAO_CLIENT_SECRET` | 카카오 로그인. Client Secret은 콘솔에서 활성화했을 때만 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 네이버 로그인 |
| `SOCIAL_REDIRECT_URIS` | 허용 redirect URI 쉼표 목록. 미설정 시 `development`·`test`는 `http://localhost:8081/auth/callback,http://localhost:3000/auth/social/callback`, 그 밖(미지정 포함)은 빈 목록 |
| `LOGIN_MAX_FAILURES`, `LOGIN_IP_MAX_FAILURES`, `LOGIN_ACCOUNT_MAX_FAILURES`, `LOGIN_FAILURE_WINDOW_SECONDS` | 비밀번호 로그인 실패 제한. 기본 5회(IP+아이디)·20회(IP)·20회(아이디, 모든 IP 합산)·900초. 아이디 합산 한도는 여러 IP로 나눠 시도하는 추측을 막고, 성공 한 번으로 지워지지 않는다(다른 곳의 실패는 남음). [로그인 시도 제한](../_docs/api/01-identity/login.md#로그인-시도-제한) |
| `TRUST_PROXY` | Express `trust proxy`. 요청 제한(로그인 시도, 재생 세션 발급, 분석 이벤트)이 보는 클라이언트 IP를 정한다. 신뢰할 프록시 수(예: 플랫폼 로드밸런서 하나면 `1`) 또는 프록시 주소·대역 쉼표 목록(`loopback`, `10.0.0.0/8` 등). **`development`·`test` 밖(미지정 포함)에서는 필수**: 비거나 `false`·`0`이면 서버 시작(`main.ts`) 때 무엇을 넣을지 알려 주는 오류로 멈춘다. 로드밸런서 뒤에서 비워 두면 모든 요청이 그 주소로 보여 IP 한도를 모두가 나눠 쓰기 때문이다. 로컬 개발에서 비우면 직접 연결한 주소를 쓰고 `X-Forwarded-For`를 무시한다. 프록시 없이 직접 여는 배포는 `loopback`(직접 연결한 주소가 그대로 쓰임). `true`는 클라이언트가 보낸 값을 믿게 되므로 시작을 거부한다. CLI(마이그레이션·`analytics:daily`·`content:publish-due`·`db:hash-passwords`)는 검사하지 않는다. 판단은 `src/common/http/clientIp.ts`, 시작 검사는 `src/common/runtimeEnv.ts`의 `assertProductionConfig` |
| `REDIS_URL` | 선택. 넣으면 로그인 실패 횟수와 [요청 횟수 제한](#요청-횟수-제한)을 Redis에 두어 서버 여러 대가 같은 횟수를 본다(`redis://[:비밀번호@]호스트:6379`, TLS는 `rediss://`). 비우면 서버 메모리. 재생 세션·분석 이벤트 한도는 값과 상관없이 메모리. Redis가 끊기면 로그인을 막지 않고 그동안 서버별 메모리로 세며 오류 로그를 한 번 남긴다. [로그인 시도 제한](../_docs/api/01-identity/login.md#로그인-시도-제한) |
| `SOCIAL_NATIVE_RETURN_URI` | 네이티브 중계 후 앱으로 돌아갈 주소. 기본 `aivideo-av://auth/callback` |
| `AD_REWARD_PROVIDER` | 광고 보상 확인 방식. `admob`(AdMob SSV 콜백이 검증될 때만 지급) 또는 `dev`(앱의 완료 요청만으로 지급). 미설정이면 `development`는 `dev`, 그 밖(미지정 포함)은 `admob`. `dev`는 `NODE_ENV=development`에서만 허용하며 다른 환경에서 지정하면 서버가 시작하지 않는다. [광고 보상](../_docs/api/05-economy/ad-rewards.md) |
| `ADMOB_REWARDED_AD_UNIT_IDS` | SSV를 받을 AdMob 보상형 광고 단위 ID 쉼표 목록(`ca-app-pub-…/123` 또는 `/` 뒤 숫자). 운영 필수. 비우면 모든 SSV 지급을 거절하고 시작 시 경고 |

운영 실행·마이그레이션 전 PowerShell에서 `$env:NODE_ENV = 'production'`을 설정하고 `.env.production`의 실제 값을 채운다. 미지정도 운영으로 취급하지만 명시를 권장한다.

로컬 개발 명령 `start:dev`·`start:debug`·`db:seed`·`test:api`·`test:api:parallel`은 `scripts/developmentEnv.mjs`가 `NODE_ENV`가 없을 때만 `development`로 채워 실행한다(Windows cmd·PowerShell·sh 공통). 이미 지정한 값은 바꾸지 않는다. `start`·`start:prod`·`db:migration:*`·`db:hash-passwords`는 환경을 채우지 않으므로 로컬 개발 DB에 쓸 때는 먼저 `$env:NODE_ENV = 'development'`를 설정한다. 그렇지 않으면 `.env.production`을 읽는다. 단위 테스트는 Vitest가 `NODE_ENV=test`를 설정한다.

이미지는 공개 S3 URL, FULL·PREVIEW 영상과 자막은 비공개다. 영상·자막 서명 URL은 모든 환경에서 권한 검사를 통과한 요청에만 발급하며 1시간 후 만료된다. 웹에서 재생하려면 버킷 CORS에 앱 origin의 `GET`·`HEAD`를 허용해야 한다. 서명에 필요한 설정·자격 증명이 없으면 서버 로그에 누락 항목(예: `S3_BUCKET is not set`, `AWS credentials unavailable`)을 남기고 503을 반환한다. 재생 권한은 [회차 계약](../_docs/api/04-playback/episodes.md), URL 노출은 [공통 규칙](../_docs/api/00-overview/conventions.md#미디어와-인증)을 따른다.

이미지 키는 `src/content/mediaStorage.ts`로 생성하고 public ACL 없이 업로드한다. 허용 패턴은 `dramas/*/images/*/*.webp`, `dramas/*/episodes/*/images/*.webp`, `genres/*/images/*.webp`다. 회차 본편 영상은 `dramas/*/episodes/*/videos/*.mp4`(비공개)다. 관리자 업로드는 이 규칙의 포스터·회차 표지·본편 키를 `admin/src/lib/mediaKeys.ts`에 그대로 따라 쓴다([관리자 업로드](../admin/README.md#업로드)). 로컬 이미지 API는 없다.

DB 저장·비교와 API 전달은 UTC다. 세션 시간대·드라이버·기존 기본값 확인은 [DB 시간 규칙](../_docs/AI_DRAMA_data_model/00-overview/common-rules.md#시간-저장비교-기준)을 따른다.

## 운영 배포 체크리스트

배포 전 위에서 아래 순서로 확인한다. 값은 `.env.production`이나 배포 환경 변수에만 넣고 저장소·채팅·로그에 남기지 않는다.

| 순서 | 항목 | 확인 기준 |
| --- | --- | --- |
| 1 | 배포 브랜치 | 운영은 `main`에서만 빌드·배포한다. `dev`는 통합 브랜치이며 `dev` → `main` PR 병합 후 `main`에서 build·lint·test가 통과한 커밋만 배포한다 |
| 2 | `NODE_ENV=production` | 프로세스 환경에 명시한다. 미지정도 운영으로 취급하지만 명시를 필수로 운영한다. `development`면 가짜 소셜 로그인·개발용 광고 보상·`DB_SYNCHRONIZE`가 켜진다 |
| 3 | `TRUST_PROXY`(백엔드)·`ADMIN_TRUST_PROXY`(관리자) | 두 서버 모두 **서버 시작 때 검사해 비어 있으면 시작하지 않는다**. 먼저 배포 구조에서 각 서버 앞 프록시 수(로드밸런서·CDN 홉 수)를 확인하고 그 서버 기준 값을 넣는다: 로드밸런서 하나 뒤면 `1`, 로드밸런서 앞에 CDN이 하나 더 있으면 `2`, 또는 프록시 주소·대역 쉼표 목록. 구조가 확정되지 않았으면 `1`로 시작한다. **실제보다 큰 숫자는 클라이언트가 `X-Forwarded-For`로 아무 IP나 지어내 IP 한도를 피하게 하므로 크게 잡지 않는다.** 배포 직후 확인: 테스트 아이디로 일부러 로그인을 틀려 한도(아이디당 5회)에 걸리게 하고, 서버 로그의 `Login attempt limit reached for client IP …`(관리자는 `Admin login attempt limit reached …`)가 내 공인 IP인지 본다. 로드밸런서 사설 주소가 찍히면 값이 작고, 내가 지어 보낸 `X-Forwarded-For` 값이 찍히면 값이 크다. 서버는 프록시를 거쳐서만 열리게 한다. `true`·`0`·`false`는 거부. [관리자 로그인](../admin/README.md#로그인) |
| 3-1 | `REDIS_URL`(선택) | 백엔드를 여러 대 띄우면 넣는다. 없으면 로그인 실패 횟수를 서버마다 따로 세어 실제 한도가 대수만큼 늘어난다. 재생 세션·분석 이벤트 한도는 Redis를 쓰지 않는다 |
| 4 | JWT 키 | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`을 개발과 다른 무작위 값으로. [인증 문서](../_docs/api/00-overview/authentication.md) |
| 5 | AWS·S3 | `AWS_REGION`, `S3_BUCKET`, 자격 증명(액세스 키 또는 IAM 역할, `s3:GetObject`). 버킷은 비공개 유지. 버킷 CORS에 앱 origin `GET`·`HEAD`, 관리자 origin `PUT`·`GET`·`HEAD` 허용(아래 JSON). 관리자에는 별도 IAM 자격 증명(`dramas/*`에 `s3:PutObject`·`s3:GetObject`·`s3:DeleteObject`, [관리자 README](../admin/README.md#환경실행))과 같은 `AWS_REGION`·`S3_BUCKET`을 넣는다. 없으면 재생 API 503, 관리자 업로드 실패 |
| 6 | 소셜 로그인 키 | `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `KAKAO_REST_API_KEY`(`KAKAO_CLIENT_SECRET`은 활성화 시), `NAVER_CLIENT_ID`/`NAVER_CLIENT_SECRET`. 키가 없는 제공자는 운영에서 503(가짜 제공자는 개발 전용) |
| 7 | `SOCIAL_REDIRECT_URIS` | 운영 앱 콜백(`https://{앱 도메인}/auth/callback`)과 API 콜백(`https://{API 도메인}/auth/social/callback`)을 쉼표로. 운영 기본값은 빈 목록이라 비우면 소셜 로그인 불가. 각 제공자 콘솔 redirect URI와 정확히 일치 |
| 8 | `WEB_CORS_ORIGINS` | 운영 웹 앱 origin만 |
| 9 | 광고 보상 | (a) `AD_REWARD_PROVIDER` 비움 또는 `admob`, `ADMOB_REWARDED_AD_UNIT_IDS`에 보상형 **광고 단위 ID**(`ca-app-pub-…/…`)만 쉼표로(앱 ID `ca-app-pub-…~…`가 섞이면 시작 거부). (b) 11번 마이그레이션 뒤 운영 DB 보상 행을 아래 SQL로 확인. (c) AdMob 콘솔 각 보상형 광고 단위의 서버 측 확인 URL에 `https://{API 도메인}/ad-rewards/ssv/admob` 등록, 보상 수량을 활성 보상의 `reward_points`와 같게. (d) 앱 빌드 환경에 실제 AdMob 앱 ID(`ADMOB_IOS_APP_ID`, `ADMOB_ANDROID_APP_ID`)와 광고 단위 ID(`EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_*`). [광고 보상 설정](#광고-보상-설정) |
| 10 | DB 백업 | 마이그레이션 전에 복원 가능한 백업을 만들고 복원 절차를 확인한다. 백업은 저장소 밖에 둔다 |
| 11 | 마이그레이션 | `DB_SYNCHRONIZE=false` 확인 → `build` → `db:migration:show` → `db:migration:run`. 평문 비밀번호를 scrypt로 바꾸는 `HashUserPasswords20261203000000`은 **되돌릴 수 없으므로 반드시 10번 백업 후** 새 코드 배포와 같은 때에 실행한다(코드만 먼저 배포하면 평문 계정 로그인 실패). [비밀번호 해시 이관](#비밀번호-해시-이관) |
| 12 | 서버 시작 | `start:prod` 후 로그에 설정 오류가 없는지, 재생·로그인이 되는지 확인 |
| 13 | 일별 집계 예약 | 매일 00:10 KST에 `node dist/analytics/analyticsDaily.js`. [분석 일별 집계](#분석-일별-집계) |
| 14 | 콘텐츠 공개 예약 | 1분마다 `node dist/content/publishDue.js`. [콘텐츠 공개 예약](#콘텐츠-공개-예약) |
| 15 | seed 미실행 | `db:seed`는 운영에서 실행하지 않는다(개발 계정·포인트 생성, 운영 `NODE_ENV`에서는 거부) |

5번 버킷 CORS(콘솔 → 버킷 → 권한 → CORS). `{앱 origin}`·`{관리자 origin}`은 `https://…` 형태의 운영 주소로 바꾼다. 개발 버킷에는 로컬 관리자 `http://127.0.0.1:3001`과 앱 `http://localhost:8081`을 넣는다.

```json
[
  {
    "AllowedOrigins": ["{앱 origin}"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 3000
  },
  {
    "AllowedOrigins": ["{관리자 origin}"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

9번 보상 행 확인(마이그레이션 `SeedAdRewardOffers20261205000000`이 넣는다). `AD_REWARD_DEFAULT` 20·5·1, `AD_REWARD_BONUS` 50·2·1이 나와야 한다. 관리자 화면에서 바꾼 뒤라면 그 값이다.

```sql
SELECT code, reward_points, daily_limit, is_active, updated_at FROM ad_reward_offers ORDER BY id;
SELECT * FROM ad_reward_offer_changes ORDER BY id DESC LIMIT 20;  -- 관리자 변경 기록
```

## 소셜 로그인 설정

Google·카카오·네이버 로그인은 서버 측 인가 코드 방식이다. 계약은 [소셜 로그인 API](../_docs/api/01-identity/social-login.md)를 따른다. 제공자 키는 백엔드 환경 파일에만 넣고 프론트(`EXPO_PUBLIC_*`)에는 넣지 않는다. 요청 범위는 제공자 사용자 ID와 선택 닉네임뿐이며 이메일은 받지 않는다.

### 키 없이 개발하기

`NODE_ENV=development`이고 제공자 키가 비어 있으면 그 제공자는 개발용 가짜 제공자로 동작한다. 버튼을 누르면 백엔드의 `/auth/social/dev/authorize` 화면이 열리고, 테스트 사용자 ID(예: `tester1`)를 넣고 "로그인"하면 실제 흐름과 같이 앱으로 돌아온다. 같은 ID는 같은 계정이고 새 ID는 새 회원(첫 이용 설정부터)이다. "취소"는 제공자 취소(`access_denied`)를 흉내 낸다. 키를 채운 제공자는 가짜 화면을 쓰지 않으며, 운영에서 키가 없으면 503이다.

1. 백엔드·프론트를 평소대로 실행하고 `http://localhost:8081/auth/login`을 연다.
2. 원하는 제공자 버튼 → 개발용 로그인 화면에서 ID 입력 → 로그인.
3. 새 ID면 약관 동의·생년월일 입력 후 홈, 같은 ID로 다시 로그인하면 바로 홈으로 간다.

### Redirect URI

제공자에 등록하는 주소는 모두 http(s)다. 제공자들이 앱 스킴(`aivideo-av://`)을 redirect URI로 받지 않기 때문에, 네이티브는 백엔드 중계 주소 `{API 주소}/auth/social/callback`을 등록하고 백엔드가 앱 스킴으로 다시 보낸다.

| 용도 | 개발 값 | 운영 값 |
| --- | --- | --- |
| 웹 | `http://localhost:8081/auth/callback` | `https://{웹 도메인}/auth/callback` |
| 네이티브(백엔드 중계) | `http://localhost:3000/auth/social/callback` | `https://{API 도메인}/auth/social/callback` |
| 앱으로 돌아갈 주소(`SOCIAL_NATIVE_RETURN_URI`) | `aivideo-av://auth/callback`. Expo Go는 `exp://{LAN IP}:8081/--/auth/callback` | `aivideo-av://auth/callback` |

세 제공자 모두에 웹·네이티브 두 주소를 등록하고, 같은 값을 쉼표로 `SOCIAL_REDIRECT_URIS`에 넣는다. 미설정 시 개발 기본값은 위 개발 값 두 개, 운영 기본값은 빈 목록(모두 거절)이다. 실제 기기에서 `localhost` 대신 LAN IP를 쓰면 그 주소도 등록해야 한다. Google은 `localhost`가 아닌 http 주소를 받지 않으므로 기기 테스트에는 https 터널 주소가 필요하다.

### Google Cloud Console

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 만들거나 고른다.
2. "API 및 서비스 → OAuth 동의 화면(Google 인증 플랫폼)"에서 사용자 유형 **외부**, 앱 이름·지원 이메일을 넣는다. 범위는 `openid`, `profile`만 추가한다(민감 범위 아님). 게시 전 "테스트" 상태에서는 등록한 테스트 사용자만 로그인할 수 있다.
3. "사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID"에서 애플리케이션 유형 **웹 애플리케이션**을 고른다.
4. "승인된 리디렉션 URI"에 위 웹·네이티브 주소를 넣는다. 자바스크립트 원본은 필요 없다(코드 교환은 서버가 한다).
5. 발급된 클라이언트 ID·보안 비밀을 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`에 넣는다. 두 값이 모두 있어야 실제 Google을 쓴다.

### Kakao Developers

1. [Kakao Developers](https://developers.kakao.com/) → 내 애플리케이션 → 애플리케이션 추가하기.
2. 앱 키의 **REST API 키**를 `KAKAO_REST_API_KEY`에 넣는다.
3. 플랫폼 → Web 플랫폼 등록에 `http://localhost:8081`(운영 웹 도메인)을 넣는다.
4. 카카오 로그인 → 활성화 설정 **ON**, Redirect URI에 위 웹·네이티브 주소를 등록한다.
5. 카카오 로그인 → 동의항목에서 **닉네임**만 "선택 동의"로 설정한다. 이메일 등 다른 항목은 켜지 않는다.
6. 보안(카카오 로그인 → 보안) → Client Secret 코드를 생성하고 활성화한 뒤 `KAKAO_CLIENT_SECRET`에 넣는다(권장. 비활성화 상태면 비워 둔다).
7. PKCE: 인가 요청에 `code_challenge`(S256)와 토큰 요청에 `code_verifier`를 보낸다. Google·카카오는 앱이 `codeChallenge`·`codeVerifier`를 **반드시** 보내야 하며, 없으면 400 `AUTH_INVALID_SOCIAL_LOGIN_INPUT`이다(네이버만 예외). 카카오 공식 REST 문서에는 PKCE 파라미터가 따로 나와 있지 않고 데브톡 답변으로만 지원이 확인되므로, 실제 키로 처음 로그인할 때 토큰 교환이 되는지 확인한다.

### Naver Developers

1. [NAVER Developers](https://developers.naver.com/apps/) → Application → 애플리케이션 등록.
2. 사용 API **네이버 로그인**, 제공 정보는 **별명**만 "추가"(선택)로 고른다. 이메일·이름 등은 고르지 않는다.
3. 로그인 오픈 API 서비스 환경 **PC 웹**: 서비스 URL `http://localhost:8081`(운영 웹 도메인), 네이버 로그인 Callback URL에 위 웹·네이티브 주소를 넣는다(최대 5개).
4. Client ID·Client Secret을 `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`에 넣는다. 두 값이 모두 있어야 실제 네이버를 쓴다.
5. 검수 전 "개발 중" 상태에서는 멤버관리에 등록한 아이디만 로그인할 수 있다. 출시 전 검수를 요청한다. 네이버는 PKCE를 지원하지 않아 `state`를 토큰 요청에도 보낸다.

### 확인

키를 넣고 백엔드를 다시 시작한 뒤 `/auth/login`에서 버튼을 누르면 가짜 화면 대신 제공자 로그인 화면이 열려야 한다. 오류 코드는 [소셜 로그인 오류](../_docs/api/01-identity/social-login.md#오류)를 본다. DB에는 `user_social_accounts`(제공자·제공자 사용자 ID)와 첫 이용 설정 후 `user_terms_agreements`, `users.birth_date`·`onboarding_completed_at`이 생긴다. 마이그레이션은 `AddSocialLoginOnboarding20261201000000`이다.

## 요청 횟수 제한

출시용 한도. 고정 구간(첫 요청부터 60초)마다 세고, 넘으면 429 `HTTP_TOO_MANY_REQUESTS`와 `Retry-After`(초)를 돌려주며 처리하지 않는다. 값은 `src/common/http/requestRateLimit.ts`의 `RATE_LIMITS`에 있다. `REDIS_URL`이 있으면 서버 여러 대가 같은 횟수를 본다(없거나 Redis가 끊기면 서버별 메모리).

| 대상 | 한도 | 기준 |
|---|---|---|
| 광고 보상 시작 `POST /me/ad-rewards/:offerUuid/claims` | 60초 10번 | 사용자 |
| 회차 구매 `POST /me/episodes/:uuid/purchaseSingle` | 60초 20번 | 사용자 |
| 검색 `GET /dramas?q=…` (검색어가 있을 때만) | 60초 60번 | IP |
| 소셜 로그인 `POST /auth/social/:provider/authorize`, `POST /auth/social/:provider` | 둘 합쳐 60초 30번 | IP |

광고 보상은 사용자·상품마다 열린 시도를 하나만 둔다. 열린 시도가 있으면 시작 요청은 새로 만들지 않고 그 시도(같은 `claimUuid`·약속한 금액·남은 만료 시각)를 돌려준다. 이미 보여 준 광고의 SSV가 그 시도를 그대로 찾을 수 있게 하려는 것이다. 열린 시도는 오늘의 `STARTED` 중 다음 둘을 모두 만족하는 것뿐이다(마이그레이션 `AddClaimClientReportedAt20261207000000`).
- 앱이 아직 완료 요청을 보내지 않았다(`client_reported_at`이 비어 있음). 완료를 보낸 시도는 그 광고의 몫이라, SSV가 늦어 앱이 다시 광고를 보더라도 새 시도를 만든다(두 번째 광고가 첫 광고의 SSV로 닫힌 시도에 묶여 지급되지 않는 일을 막음).
- 만료(30분)까지 5분 넘게 남았다. 곧 만료될 시도를 넘기면 광고를 다 본 뒤 만료돼 지급되지 않으므로 새 시도를 만든다.

## 광고 보상 설정

광고 보상 흐름·서명 확인 방법·오류는 [광고 보상 API](../_docs/api/05-economy/ad-rewards.md)를 따른다. 보상 행은 마이그레이션 `SeedAdRewardOffers20261205000000`, 관리자 변경 기록 테이블은 `AddAdRewardOfferChanges20261205000001`이 만든다.

- 로컬 개발(`NODE_ENV=development`)은 기본 `AD_REWARD_PROVIDER=dev`라 AdMob 없이 앱의 개발용 광고 화면이나 테스트 광고로 끝까지 확인할 수 있다.
- 운영은 `AD_REWARD_PROVIDER`를 비우거나 `admob`으로 두고 `ADMOB_REWARDED_AD_UNIT_IDS`를 채운다. AdMob 콘솔의 광고 단위 → 서버 측 확인 URL에 `https://{API 도메인}/ad-rewards/ssv/admob`을 등록한다. 서버는 Google 공개 키(`https://www.gstatic.com/admob/reward/verifier-keys.json`)를 받아야 하므로 이 주소로 나가는 HTTPS를 막지 않는다.
- `ADMOB_REWARDED_AD_UNIT_IDS`에는 보상형 광고 단위 ID(`ca-app-pub-…/…`, 슬래시)만 넣는다. 앱 ID(`ca-app-pub-…~…`, 물결)는 SSV의 `ad_unit`과 맞을 수 없어 넣으면 서버가 시작하지 않는다. 앱 ID는 프론트 빌드 환경(`ADMOB_*_APP_ID`, [프론트 광고 보상](../front/README.md#광고-보상))에 넣는다.
- 운영 보상 행은 `db:migration:run`이 넣는다(`AD_REWARD_DEFAULT` 20P·하루 5번, `AD_REWARD_BONUS` 50P·하루 2번, uuid는 개발 seed와 같음). 출시는 20P만 연다: `DeactivateBonusAdReward20261206000001`이 이미 들어간 50P 행을 끄고(개발 seed도 50P는 비활성), 되돌리기(`down`)는 다시 켠다. 같은 uuid·code 행이 있으면 아무 값도 바꾸지 않으므로 다시 실행해도 관리자가 바꾼 값이 유지된다. 되돌리기(`down`)는 시도(`ad_reward_claims`)가 가리키지 않는 두 행만 지운다(FK가 없어 기록을 지키려고 남김).
- 보상 포인트·하루 횟수·활성 여부는 [관리자 화면](../admin/README.md#광고-보상) `/ad-rewards`에서 바꾼다. SSV `reward_amount`가 보상의 `reward_points`와 다르면 거절되므로, 보상 포인트를 바꾸면 AdMob 콘솔 광고 단위의 보상 수량도 같은 값으로 바꾼다.
- 보상마다 광고 단위를 둔다(`ad_unit_id_android`·`ad_unit_id_ios`, 마이그레이션 `AddAdUnitsAndGuardianConsent20261206000000`). AdMob 모드에서는 단위가 연결된(빈 문자열·공백만 있는 값은 없는 것으로 봄) 보상만 목록에 나오고 시작할 수 있으며, SSV의 `ad_unit`이 그 보상의 단위가 아니거나 보상에 단위가 없으면 거절한다. 광고 단위 하나에는 보상 수량이 하나뿐이므로 50P를 다시 열려면 AdMob에서 보상 수량 50짜리 단위를 만들어 연결한 뒤 켠다.

### 출시 배포 절차(광고 보상·보호자 동의)

관리자 화면에 광고 단위 입력칸과 보호자 동의 처리 화면이 생기기 전까지는 아래 SQL로 처리한다. **1번을 빠뜨리면 AdMob 모드에서 광고 보상 상품이 하나도 보이지 않는다.**

1. `db:migration:run` 뒤, 앱이 지금 쓰는 광고 단위(보상 수량 20)를 20P 보상에 연결한다. 같은 단위가 `ADMOB_REWARDED_AD_UNIT_IDS`에도 있어야 한다.
   ```sql
   UPDATE ad_reward_offers
      SET ad_unit_id_android = 'ca-app-pub-…/…', ad_unit_id_ios = 'ca-app-pub-…/…', updated_at = CURRENT_TIMESTAMP(3)
    WHERE code = 'AD_REWARD_DEFAULT';
   SELECT code, reward_points, is_active, ad_unit_id_android, ad_unit_id_ios FROM ad_reward_offers;  -- 20P만 활성·단위 있음
   ```
2. 보호자 동의 완료(`GRANTED`)는 앱 API로 만들 수 없다. 실제 보호자 확인 절차를 거친 사용자만, 운영자가 관리자 화면에서 근거(증빙 메모)와 함께 기록한다. 기록은 `guardian_consent_changes`(마이그레이션 `AddAdUnitChangesAndGuardianConsentChanges20261208000000`)에 누가(`operator_user_id`)·언제(`created_at`)·무엇에서 무엇으로(`previous_status`→`status`)·무엇을 근거로(`evidence_note`, 1~500자) 남는다. 관리자는 아래 두 문장을 **한 트랜잭션**으로 실행하고, 첫 UPDATE가 바꾼 행이 1이 아니면(없는 사용자·이미 `GRANTED`) 롤백한다. `users`에는 동의 칼럼만 UPDATE 권한이 있다([관리자 DB 계정](../admin/README.md#db-계정)).
   ```sql
   UPDATE users SET guardian_consent_status = 'GRANTED', guardian_consent_updated_at = CURRENT_TIMESTAMP(3), updated_at = CURRENT_TIMESTAMP(3)
    WHERE uuid = ? AND guardian_consent_status IN ('NONE', 'PENDING');            -- affectedRows = 1 이어야 함
   INSERT INTO guardian_consent_changes (user_id, operator_user_id, previous_status, status, evidence_note)
   SELECT u.id, ?, ?, 'GRANTED', ? FROM users u WHERE u.uuid = ?;              -- previous_status = 화면에 보였던 값(NONE·PENDING)
   ```
   관리자 화면을 쓸 수 없는 비상시에만 위 두 문장을 DB에서 직접 실행한다(근거 메모와 운영자 id는 똑같이 넣는다). 기록 확인: `SELECT * FROM guardian_consent_changes ORDER BY id DESC LIMIT 20;`
3. 온보딩(생년월일 입력)을 끝내지 않은 소비자 계정은 나이를 알 수 없어 구매·광고 보상이 403 `ONBOARDING_REQUIRED`로 막힌다. 생년월일을 지어 넣는 보정은 하지 않는다(동의 규칙을 건너뛰게 됨). 앱이 `onboardingRequired`(소셜 로그인 응답·`GET /me`)나 이 오류로 온보딩 화면에 보낸다. 대상 수는 아래로 확인한다.
   ```sql
   SELECT account_type, COUNT(*) FROM users
    WHERE account_type NOT IN ('OPERATOR', 'PARTNER') AND status = 'ACTIVE' AND onboarding_completed_at IS NULL
    GROUP BY account_type;
   ```
   보호자 동의 검사는 `OPERATOR`·`PARTNER`만 빼고 모든 계정 유형(`MEMBER`·`GUEST` 등)에 적용된다.

## 분석 일별 집계

관리자 지표(조회수·평균 시청 비율·완주율·구간 도달)의 일별 집계와 90일 지난 원본 삭제는 서버 안 타이머가 아니라 외부 스케줄러가 CLI로 실행한다. 규칙은 [분석 데이터 모델](../_docs/api/06-analytics/data-model-proposal.md#일별-집계-작업)을 따른다. 스키마는 마이그레이션 `AddPlaybackAnalytics20261204000000`(`playback_sessions`, `episode_daily_stats`, `episode_daily_reach`)이다.

```powershell
npm --prefix back run build
$env:NODE_ENV = 'production'                                  # 로컬 개발 DB면 'development'
npm --prefix back run analytics:daily                         # = node dist/analytics/analyticsDaily.js
npm --prefix back run analytics:daily -- --date 2026-12-01   # 특정 KST 날짜만 다시 계산(삭제 안 함)
```

- **스케줄러 설정(운영자):** 매일 **00:10 KST**(= 15:10 UTC)에 `back/` 폴더에서 `node dist/analytics/analyticsDaily.js`를 한 번 실행한다. 예: cron `10 15 * * *`(서버 시간대 UTC) 또는 `CRON_TZ=Asia/Seoul` + `10 0 * * *`. 실행 환경에는 API와 같은 `NODE_ENV`·`DB_*` 값(`.env.production` 또는 환경 변수)이 필요하다. 아직 배포 환경에 등록되지 않았다.
- 기본 실행은 KST 어제·그제·사흘 전(D-1~D-3)을 다시 계산하고, 만든 지 90일이 지난 `playback_sessions`를 1000행씩 지운다. 같은 날짜를 다시 실행해도 결과가 같으므로 실패하면 그냥 다시 실행한다.
- 동시 실행은 MySQL 이름 잠금(`GET_LOCK('aivideo.analytics_daily', 0)`)으로 막는다. 종료 코드: 0 성공, 1 실패, 2 다른 실행이 잠금을 잡고 있어 아무것도 바꾸지 않음.
- 하루를 넘겨 실행하지 못했으면 빠진 날짜를 `--date`로 하나씩 다시 계산한다. 90일이 지나 원본이 지워진 날짜는 다시 계산할 수 없다.
- 탈퇴 사용자 원본 삭제는 탈퇴 기능과 함께 붙인다(`TODO(account withdrawal)`).

## 콘텐츠 공개 예약

관리자 업로드는 작품·회차를 `SCHEDULED`로 저장한다. 공개 예정 일시(`published_at`)가 지난 `SCHEDULED` 행은 외부 스케줄러가 CLI로 공개한다. 관리자 화면의 공개하기 버튼과 같은 규칙이다(`admin/src/lib/publish.ts`).

```powershell
npm --prefix back run build
$env:NODE_ENV = 'production'                 # 로컬 개발 DB면 'development'
npm --prefix back run content:publish-due    # = node dist/content/publishDue.js
```

- **스케줄러 설정(운영자):** `back/` 폴더에서 `node dist/content/publishDue.js`를 **1분마다** 실행한다. 예: cron `* * * * *`. 앱은 `published_at`이 지나야 보여 주므로, 실행 간격만큼 늦게 보일 수 있다. 실행 환경에는 API와 같은 `NODE_ENV`·`DB_*` 값이 필요하다. 아직 배포 환경에 등록되지 않았다.
- 한 트랜잭션에서 ① `published_at`이 지났고 `FULL` 영상이 있는 `SCHEDULED` 회차 → `PUBLISHED`, ② `published_at`이 지났고 이미 보이는 공개 회차가 있는 `SCHEDULED` 작품 → `PUBLISHED`. 영상이 없는 회차(재생 404)와 볼 회차가 없는 작품은 공개하지 않는다.
- `published_at`은 바꾸지 않고, `PUBLISHED`·`HIDDEN` 행은 건드리지 않는다. 다시 실행해도 결과가 같으므로 실패하면 그냥 다시 실행한다. 공개 취소는 관리자 화면에서 `HIDDEN`으로 바꾼다(삭제 없음).
- 동시 실행은 MySQL 이름 잠금(`GET_LOCK('aivideo.content_publish_due', 0)`)으로 막는다. 종료 코드: 0 성공, 1 실패, 2 다른 실행이 잠금을 잡고 있어 아무것도 바꾸지 않음.

## Seed·마이그레이션

```powershell
npm --prefix back run db:seed
```

seed는 수동 개발 명령이며 서버 시작·빌드·마이그레이션·API 테스트가 자동 실행하지 않는다. 운영 배포에 포함하지 않으며 `NODE_ENV=development`가 아니면(미지정 포함) 실행을 거부한다. 카탈로그는 고정 UUID로 upsert한다. 개발 `admin`(`00000010-0000-4000-8000-000000000001`, `OPERATOR`)·지갑·최초 100포인트는 없을 때만 생성하고 기존 잔액·지급은 보존한다. 지급 원장 키는 `seed:admin:initial-points:v1`이다.

키·관계 변경 전 복원 가능한 백업을 만들고, 별도 복원 DB에서 up·down·up을 리허설한다. 행 수·UUID·관계·미디어 `storage_key` 보존을 비교한 뒤 대상 DB에 적용하고 스키마·애플리케이션을 확인한다. 백업·자격 증명은 저장소 밖에 둔다.

**MySQL DDL은 암묵적으로 커밋된다.** 실패 시 실제 스키마를 조사하고 필요하면 검증된 백업을 복원한다. 부분 적용을 전체 롤백으로 간주하거나 재실행·down이 안전하다고 가정하지 않는다.

```powershell
npm --prefix back run build
npm --prefix back run db:migration:show
npm --prefix back run db:migration:run
npm --prefix back run start:prod
```

### 비밀번호 해시 이관

`HashUserPasswords20261203000000`: `users.password`의 평문 값을 scrypt 해시로 바꾼다. 이미 `scrypt$`로 시작하는 값과 NULL(소셜 전용 사용자)은 건드리지 않으므로 다시 실행해도 바뀌는 것이 없다. 스키마 변경은 없다.

- **되돌릴 수 없다.** 해시에서 평문을 복원할 수 없으므로 down은 아무것도 하지 않는다. 적용 전 백업을 만든다.
- 이 코드를 배포하면 평문 행으로는 앱·관리자 로그인이 실패한다. 배포와 같은 때에 실행한다.
- 마이그레이션 이력을 쓰는 DB는 위 `db:migration:run`으로 적용한다.
- `DB_SYNCHRONIZE`로 만든 로컬 개발 DB처럼 과거 마이그레이션이 이력에 없으면 `db:migration:run`이 과거 DDL까지 실행하려 하므로, 같은 변환만 하는 다음 명령을 쓴다.

```powershell
npm --prefix back run db:hash-passwords
```

### 시청 진행률 키 이관

`ReplaceWatchProgressEpisodeWithVideo20261103000000`: `user_watch_progress`의 `(user_id, episode_id)`를 `(user_id, video_id)`로 변경하며 `video_id`는 `content_videos.id`다.

- 쓰기를 중단하고 실행 중인 백엔드의 `DB_SYNCHRONIZE=false`를 확인한다. 실제 스키마와 이력을 대조하며 synchronize가 이미 바꾼 스키마에 과거 pending 마이그레이션을 자동 실행하지 않는다.
- up은 기존 키·사용자별 최근 재생 인덱스·위치 CHECK를 검사한다. MySQL TypeORM `getTable()`은 CHECK를 노출하지 않아 `information_schema`로 실제 제약을 확인한다. Entity 선언만으로 충분하지 않다.
- 공개 상태와 관계없이 회차의 `display_order`가 가장 낮은 `EPISODE`/`FULL` 영상으로 매핑한다. 회차·영상 누락은 첫 DDL 전에 실패한다.
- 위치·완료 여부·`last_played_at`·`created_at`·`updated_at`과 기존 인덱스·CHECK를 보존한다. `video_id` 인덱스를 추가하며 물리 외래 키는 만들지 않는다. 양방향 리허설에서 사용자별 매핑·행 수·보존 값을 비교한다.
- down은 부모 회차가 있는 `EPISODE`/`FULL`만 허용한다. PREVIEW·누락 참조·사용자별 한 회차의 여러 영상 행은 데이터 손실 때문에 거부한다. DDL 실패 후 열·인덱스·기본 키를 확인한다.
- 리허설 DB 이름으로 새 DataSource를 만들고 DDL 전 `SELECT DATABASE()`, `dataSource.options.database`, `dataSource.driver.database`가 모두 해당 DB인지 확인한다. 초기화된 source의 `setOptions()`만으로 MySQL 연결 대상은 바뀌지 않는다.
- 실제 스키마·백업 값이 이관 결과와 정확히 일치하고 해당 마이그레이션만 이력에 누락됐을 때만 TypeORM fake migration으로 이력을 맞춘다. 변환된 스키마에 DDL을 재실행하지 않는다.

## 검증

```powershell
npm --prefix back run lint
npm --prefix back run test
npm --prefix back run test:unit
npm --prefix back run test:api -- --suite saved-videos
npm --prefix back run test:api -- --suite content --suite playback
npm --prefix back run test:api:parallel
npm --prefix back run build
```

test는 단위 테스트와 전체 HTTP suite를 실행한다. API 테스트는 **현재 코드를 반영한 기존 개발 서버와 같은 MySQL**을 사용한다. Postman CLI가 PATH에 필요하며 로컬 실행에 로그인은 필요 없다. 서버가 없으면 실패로 보고 사용자에게 실행을 안내한다. runner·에이전트는 서버를 자동 시작하거나 포트를 바꾸지 않는다.

운영 모드 확인: 서버를 `NODE_ENV=production`(개발 DB 연결 값·`DB_SYNCHRONIZE=false`·`WEB_CORS_ORIGINS=http://localhost:8081`·`ADMOB_REWARDED_AD_UNIT_IDS`·`TRUST_PROXY=loopback`을 직접 지정)으로 띄운 뒤 `$env:API_TEST_AD_REWARD_PROVIDER = 'admob'; npm --prefix back run test:api -- --suite economy --suite ad-rewards`를 실행한다. 클라이언트 완료 요청만으로는 포인트가 늘지 않아야 한다.

GitHub Actions(`.github/workflows/ci.yml`)의 `back` job은 `npm ci` → build → lint(`--fix` 없음) → test:unit을 실행한다. `api` job은 MySQL 8 서비스 컨테이너·개발 seed·임시 JWT 값으로 서버를 띄워 `test:api`를 실행하지만 개발 S3 등 외부 설정이 없어 일부 suite가 실패할 수 있으므로 `continue-on-error`로 PR을 막지 않는다. DB 접속 값은 `CI_DB_PASSWORD`·`CI_DB_DATABASE` secret이 없으면 컨테이너 전용 기본값을 쓴다.

Harness의 작업별 검사·최종 전체 검증은 [플랜 규칙](../_docs/plans/README.md#finish-검증)을 따른다.

### API suite

`test:api`에 `--suite`가 없으면 아래 순서대로 전체 실행한다. 중복 선택은 한 번만 실행하며 잘못된 이름·누락 인자·형식은 API/DB 변경 전에 실패한다.

| 순서·suite | 검사 | Content lock |
| --- | --- | --- |
| 1. `http` | 루트·허용/거부 CORS·JWT preflight | shared |
| 2. `identity` | 로그인 검증·Refresh 회전/재사용/동시성/폐기·로그아웃·웹 쿠키/CSRF/익명 | shared |
| 3. `content` | 장르·드라마 목록 필터/페이징·상세·소유권·`userUuid` 위조 | shared |
| 4. `drama-pagination` | 공개 작품 0/30/31 경계·검색/장르·정렬·사용자별 프리뷰 저장 | exclusive |
| 5. `programming` | 홈 컬렉션 4종·정렬·없는 컬렉션 | shared |
| 6. `playback` | 무료/유료/프리뷰·권한·잘못된 인증·미디어 누락·사용자 위조 | shared |
| 7. `economy` | 제거된 포인트 지급 404·잔액 부족·구매/재구매·동시 중복 구매 1회 차감(실행 후 DB 지갑·원장 확인) | shared |
| 8. `ad-rewards` | 잔액·보상 목록·시도 시작/완료·중복 완료 1회 지급·완료 시점 일일 제한·다른 사용자 시도 404·만료·SSV 서명 없는/형식 오류/서명 밖 값 거절(실행 후 DB 지갑·원장·시도 상태 확인) | shared |
| 9. `watch-progress` | 무료/유료 FULL의 영상 UUID 저장·입력·UTC·완료 임계값·기록 보존 | shared |
| 10. `saved-videos` | 저장/해제·0/30/31 페이지·동일 시각·숨김·사용자 격리·FULL/PREVIEW 진행률·응답 flags | exclusive |
| 11. `watch-history` | 본인 STARTED 기록·0/30/31 페이지·동일 시각·숨김/미래/종류 오류 제외·FULL/PREVIEW 분리 | exclusive |
| 12. `point-history` | 본인 원장·0/30/31 페이지·동일 시각·전체 거래 유형·회차 공개·인증/페이지 | exclusive |
| 13. `subtitles` | 다국어 VTT/SRT·빈 자막·무료/유료 권한·숨김/미래 공개 조건·URL metadata | exclusive |
| 14. `analytics` | 재생 세션 발급(익명·로그인, `no-store`, 프리뷰 없음)·이벤트 형식 400·잘못된 JWT 401·설치 ID 한도 429(`Retry-After`)·다른 설치 ID 차단·종료 뒤 이벤트 무시·재전송 동일·시계 보정(실행 후 DB 세션 행 확인) | shared |

- 요청·assertion 원본은 suite별 컬렉션이며 `suites.mjs`가 선택·잠금을 관리한다. 기존 public 컬렉션은 사용하지 않는다. 응답·오류의 정확한 키를 검사하고 `pm.sendRequest` 응답은 collection event가 적용되지 않으므로 직접 assert한다.
- 실행마다 컬렉션·환경을 전용 임시 디렉터리에 복사한다. credentials·JWT는 출력하거나 컬렉션에 저장하지 않는다. 서명 미디어는 URL metadata만 검사하며 다운로드하지 않는다.
- catalog/detail/collection 일관성 검사 중 다른 테스트가 공유 콘텐츠를 바꾸면 안 된다. lock 대기는 완료가 아니며 획득 후 실행한다. 연결·필수 데이터·잠금 획득·timeout·assertion·cleanup 실패는 모두 실패다. 준비/검사 실패는 cleanup도 실패했다고 덮어쓰지 않는다.
- 응답 계약 변경 전후 관련 suite로 성공·업무 오류 shape를 비교한다. 전역 오류 처리 변경은 전체 suite를 실행하고 문서화된 일반 Nest 오류만 공통 body로 전환한다. assertion을 약화하지 않으며 토큰·비밀번호·쿠키·서명 URL을 담은 응답 캡처는 저장하지 않는다.

### 기본 데이터·fixture

managed 모드는 `.env.development`를 읽고 명시적인 비어 있지 않은 `DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD/DB_DATABASE`를 요구한다. 코드상 `.env` fallback도 지원한다. DB 초기화·seed는 하지 않는다.

필수 공개 데이터:

- 장르 1개 이상·공개 드라마 2개 이상. 한 드라마에 PREVIEW·무료 회차·FULL이 있는 유료 회차 2개 이상, 구매 검사용 별도 유료 회차까지 총 서로 다른 유료 회차 3개가 필요하다.
- `HOME_FEATURED`, `EDITORIAL_TOP_3`, `RECOMMENDATION_DAILY`, `HOME_CAMPAIGN`이 모두 활성 상태여야 하며 배열은 비어 있어도 된다. 재생 검사는 개발 S3 서명 설정이 필요하다.
- economy는 별도 유료 회차와 0포인트 사용자를 사용한다. 권한 사용자 지갑은 fixture가 DB에 직접 10000포인트로 만들며 포인트 지급 API를 쓰지 않는다. 별도 유료 회차를 한 번, 거부 검사용 유료 회차를 동시 3회 구매한 뒤 회차별 `EPISODE_UNLOCK` 1건과 가격 합만큼 줄어든 잔액, 0포인트 사용자의 지갑·원장 불변을 DB에서 확인한다. watch-progress는 API에서 찾은 무료 회차·권한 있는 유료 회차를 사용한다.

기본 fixture는 실행별 UUID의 사용자 2명·자격 증명·지갑과 임시 유료 권한이다. identity는 사용자만, http/programming은 사용자·DB fixture 없이 실행한다. 공개 작품·회차·미디어 ID는 API에서 찾으며 기존 사용자·잔액·자격 증명·기록은 변경하지 않는다.

| suite | 추가 fixture·검증 |
| --- | --- |
| `content` | 유료 회차 대표 FULL의 기준 진행률 |
| `ad-rewards` | 실행별 활성 보상(20P, 하루 2번)·비활성 보상·2시간 전에 시작한 만료 시도. 권한 사용자 지갑을 0으로 시작. `API_TEST_AD_REWARD_PROVIDER`(기본 `dev`)로 기대 동작을 고른다: `dev`는 완료 요청 2번만 지급(잔액 40, `AD_REWARD` 원장 2건, 시도 `COMPLETED` 2·`REJECTED` 0), `admob`은 완료 요청으로 지급하지 않음(`AD_REWARD_NOT_VERIFIED`, 잔액 0). 실제 서명이 필요한 SSV 지급·키 불일치·광고 단위·`transaction_id` 재사용은 단위 테스트(`test/unit/economy/adRewardVerifier.spec.ts`, `adRewardService.spec.ts`)가 로컬 ECDSA 키로 확인. 보상·시도는 실행 후 제거 |
| `drama-pagination` | 실행별 공개 작품 31개와 숨김·미래·미지정 공개 시각 작품, 전용 장르 2개 및 다중 장르 관계, 공개 프리뷰. 같은 공개 시각의 정렬·0/30/31 경계·필터·사용자별 저장 상태를 검사한 뒤 소유 데이터를 제거 |
| `saved-videos` | HOME_FEATURED에 연결한 실행 전용 공개 드라마·복제 이미지·PREVIEW·무료/유료 FULL. 무료 회차의 두 번째 FULL과 PREVIEW 진행률로 영상별 분리를 검증. 저장할 유료 FULL은 미구매인지 사전 확인 |
| `watch-history` | 공개 드라마를 복제해 FULL 31개·PREVIEW·대체/유료 FULL·poster-only/image-less PREVIEW·숨김/미래/종류 오류 데이터 생성. PUT으로 0/30/31 경계를 검사한 뒤 해당 실행 기록만 같은 과거 UTC로 바꿔 두 번째 pass에서 `video_id DESC` 동률 순서·인증/입력 검증 |
| `point-history` | 권한 사용자 31건·경계 사용자 30건·미권한 사용자 빈 원장. 동일/삽입순서와 다른 UTC·5가지 거래 유형·공개/숨김/미래 회차/드라마. 읽기 전후 지갑·원장·권한 snapshot 비교. 기존 공개 드라마의 제작사 ID만 읽기 전용 template으로 사용 |
| `analytics` | 공개 프리뷰와 무료 회차가 있는 작품을 API에서 찾고, 10분 전에 발급한 것처럼 만든 세션 행 2개와 실행별 설치 ID 5개를 쓴다. 실행 뒤 세션 행의 설치 ID·시각·누적값을 확인하고, 그 세션·설치 ID의 행을 지운다 |
| `subtitles` | 실행별 드라마·회차·FULL 영상·자막 행. 기존 공개 작품의 제작사 ID만 template으로 읽고, 새 미디어 객체는 업로드/다운로드하지 않음. 무료·유료의 en/SRT+ko/VTT, en-only, 빈 자막, 숨김/미래 회차와 작품을 검사하고 소유 행만 제거 |

재생 API를 부르는 suite는 `playback_sessions` 행을 만든다. 로그인 세션은 fixture 사용자와 함께, 익명 세션은 실행 중 만들어졌고 이벤트를 받지 않은(`user_id`·`install_id`가 NULL) 행을 시간 기준으로 지운다. 같은 시간에 개발 앱에서 익명으로 열고 재생하지 않은 세션도 함께 지워질 수 있다(조회가 아닌 행).

UUID는 삽입 전에 기록한다. 정리는 소유한 user/video 쌍·콘텐츠만 제거하고 Refresh 이력·권한·저장·진행률·거래·지갑을 정리한 후 사용자를 삭제한다. 숨김 영상 DELETE 성공은 fixture 제거 전에 확인한다.

`test:api:parallel`은 서로 다른 사용자/UUID의 watch-progress 두 실행이 HTTP 기록을 소유하고, 한쪽 정리가 다른 쪽을 보존하며 최종 잔여 데이터가 없는지 검사한다. content reader가 있는 동안 saved-videos writer가 exclusive lock을 기다리고 해제 후 완료하는지도 검사한다.

### 외부 Postman 환경

`API_TEST_ENVIRONMENT_FILE`로 선택한다. runner는 MySQL 연결·fixture 생성/수정/정리를 하지 않으며 Postman 옵션·credentials를 전달한다. 환경의 실제 `baseUrl`(`--env-var baseUrl=...` 포함)에 exclusive lock을 건다. 환경 파일은 Git 밖에 두고 비밀번호를 명령행 인자로 전달하지 않는다. 준비·정리와 실패 후 남은 저장/쓰기 제거는 외부 환경 소유자 책임이다.

공통으로 권한/미권한 사용자 로그인 쌍과 해당 suite의 사용자 UUID를 준비한다. 추가 계약은 다음과 같다.

| suite | 필수 변수·관계 |
| --- | --- |
| `saved-videos` 조회·유료 | `savedLookupEpisodeUuid`, `savedLookupEpisodeVideoUuid`는 무료 회차와 대표 FREE FULL. `savedPaidEpisodeUuid`, `savedPaidVideoUuid`는 유료 회차와 PAID FULL. 두 회차는 `savedOtherUserVideoUuid`가 식별하는 드라마에 속함 |
| `saved-videos` 진행률 | `savedProgressDramaUuid`, `savedProgressEpisodeUuid`, `savedProgressPrimaryVideoUuid`, `savedProgressAlternateVideoUuid`, `savedProgressPreviewVideoUuid`, `savedProgressWrongKindVideoUuid`, `savedHiddenVideoUuid`: 공개 드라마·잠금 해제된 무료 회차·대표/대체 FULL·공개 PREVIEW·DRAMA/FULL 오류·숨김 PREVIEW. 대표 FULL/PREVIEW 60000ms, 대체 FULL 90000ms. 저장 전에 상세 응답으로 UUID·가격 관계 확인 |
| `watch-history` | `entitledUserUuid`, `unentitledUserUuid`, `historyPhase=verify`, `historyDramaUuid`, `historyPreviewVideoUuid`, `historyVideoUuids`, `historyExpectedVideoUuids`, `historyHiddenVideoUuids`, `historyRecentVideoUuid`, `historyNoImageVideoUuid`, `historyPosterOnlyVideoUuid`, `historyPaidVideoUuid`, `historyAlternateVideoUuid` |
| `point-history` | 권한/미권한 로그인·UUID, `pointHistoryBoundaryLoginId`, `pointHistoryBoundaryPassword`, `pointHistoryExpectedItems` 31건, `pointHistoryBoundaryExpectedItems` 30건. 정렬은 `created_at DESC, id DESC`, 각 item의 키는 `uuid/transactionType/amount/balanceAfter/createdAt/episode`만 허용 |
| `drama-pagination` | `catalogAllQuery`, `catalogThirtyQuery`, `catalogEmptyQuery`, `catalogTailQuery`, `catalogLiteralQuery`, `catalogGenreCodeA`, `catalogGenreCodeB`, `catalogGenreName`, `catalogExpectedUuids`, `catalogThirtyExpectedUuids`, `catalogGenreExpectedUuids`, `catalogLiteralExpectedUuids`, `catalogExcludedUuids`, `catalogPreviewVideoUuid`, `catalogPreviewDramaUuid`. 기대 UUID 값은 정렬된 JSON 배열이다. 외부 환경은 fixture를 직접 준비·정리한다 |
| `subtitles` | `subtitleFreeEpisodeUuid`, `subtitlePaidEpisodeUuid`, `subtitleEmptyEpisodeUuid`, `subtitleEnglishOnlyEpisodeUuid`, `subtitleHiddenEpisodeUuid`, `subtitleFutureEpisodeUuid`, `subtitleHiddenDramaEpisodeUuid`, `subtitleFutureDramaEpisodeUuid`와 공통 권한/미권한 로그인 쌍. 외부 환경은 자막/회차/작품을 직접 준비·정리한다 |

watch-history는 사용자·공개 영상·권한 사용자의 유료 FULL 구매·진행률과 제외할 숨김/미래/종류 오류 기록을 미리 준비한다. `historyVideoUuids`는 최초 30개와 나머지를 생성한 순서, `historyExpectedVideoUuids`는 시각 동률 적용 후 전체 기대 순서다. `historyPreviewVideoUuid`는 대표 드라마 이미지 assertion에 쓴다. verify 모드는 준비된 기록을 검사하고 fixture를 생성·정리하지 않는다.

point-history는 세 사용자의 원장과 회차 공개 조건을 미리 준비하며 페이지 경계·소유권·잘못된 JWT/페이지·비공개 내부 필드 누락을 검사한다.
