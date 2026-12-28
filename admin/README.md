# Admin

AI DRAMA 관리자 웹. Next.js(App Router)이며 백엔드와 같은 MySQL DB(`aivideodb`)를 직접 읽고 쓴다. 명령은 저장소 루트에서 실행한다. 테이블 정의는 [데이터 모델](../_docs/AI_DRAMA_data_model/README.md), API는 [API 문서](../_docs/api/README.md)를 따른다. 화면 구성은 `ai/admin-dashboard` 브랜치의 관리자 시안(`_docs/spec/08_관리자_솔루션_시안.md`)을 옮겼다. 지표 정의는 저장소 밖 공유 문서인 관리자 지표 정의서 초안 v0.1(`peeka-share/metrics-definition-draft.md`)을 따르며, 시안의 노출·조회·조회율 정의와 캠페인 KPI 구성은 이 정의서로 대체됐다.

## 화면

관리자 화면에서 프로젝트는 작품(drama), 캠페인은 회차(episode)다.

| 주소 | 화면 |
| --- | --- |
| `/login` | 운영자 로그인 |
| `/` | 프로젝트 목록. 전체 KPI와 프로젝트 표 |
| `/projects/[projectId]` | 프로젝트 상세와 캠페인 표. `projectId`는 작품 uuid |
| `/campaigns/[campaignId]` | 캠페인 대시보드. `campaignId`는 회차 uuid |
| `/upload` | 새 프로젝트 또는 기존 프로젝트에 캠페인 저장. `?projectId=`로 프로젝트를 고른다 |
| `/ad-rewards` | 광고 보상(`ad_reward_offers`) 목록과 보상 포인트·하루 횟수·활성 여부·Android/iOS 광고 단위 수정 |
| `/guardian-consents` | 보호자 동의 완료 기록. `?userUuid=`로 사용자를 찾거나 동의 대기 목록에서 고르고, 최근 기록 20건을 본다 |

- 작품·회차·장르·제작사는 DB 실데이터다. 노출수·조회수·비율·이탈 곡선은 수집 테이블이 없어 `src/lib/sampleMetrics.ts`가 회차 uuid와 날짜로 만든 예시 숫자이며, 화면에 `샘플 지표`로 표시한다. 샘플 조회율은 정의(빼꼼 노출 뒤 24시간 내 전환)와 달리 조회수 ÷ 노출수로 근사하고, 작품 노출수는 회차별 샘플 노출의 합이다.
- 노출수·조회율은 작품 단위라 목록과 프로젝트 KPI에만 둔다. 캠페인 화면과 프로젝트의 캠페인 표에는 없다.
- 기간은 `?range=7|28|90`(기본 28)이고 KST 날짜 기준이다.
- 색은 앱 토큰([`front/src/common/theme/tokens.ts`](../front/src/common/theme/tokens.ts))과 같은 값을 `src/app/globals.css` 변수로 쓴다: 흰 바탕과 흰 카드(테두리), 회색 보조 면(사이드바·표 머리·탭), 보라는 주 버튼과 고른 메뉴·탭에만 쓴다. OS 설정에 따라 다크 모드로 바뀐다. 글자 대비는 두 모드 모두 4.5:1 이상이며, 회색 면 위 보조 글자만 `--muted-on-surface`로 한 단계 진하다. 앱 토큰 색이 바뀌면 이 변수도 같이 고친다.
- 로고(`public/logo.png`)와 피카 루프(`public/peeka/*.webp`, 앱의 5종을 그대로 둬서 지금 쓰지 않는 `locked`도 있다)는 `front/assets/images/peeka/`의 복사본이다. 앱 그림이 바뀌면 다시 복사한다. 피카는 `PeekaMascot`(`src/components/ui.tsx`)으로 빈 상태·오류·로딩·업로드 진행·광고 보상 안내·보호자 동의 빈 목록에만 장식으로 둔다. 움직임을 유지하려고 `next/image`가 아니라 `<img>`로 그리며, OS가 동작 줄이기를 켜면 움직이지 않는 로고를 보여 준다.

## 로그인

- `users`에서 `account_type = 'OPERATOR'`, `status = 'ACTIVE'`인 계정만 들어온다. 링크로 열 수 있게 하려고 비밀번호가 12자 미만이면 거절한다. 개발 시드 `admin/admin`은 이 화면에 들어오지 못한다. 비밀번호는 백엔드가 저장한 scrypt 해시와 비교한다(`src/lib/password.ts`, 형식은 [로그인 API](../_docs/api/01-identity/login.md#비밀번호-저장)). 평문이 남은 행으로는 로그인할 수 없으므로 먼저 백엔드의 [비밀번호 해시 이관](../back/README.md#비밀번호-해시-이관)을 실행한다.
- 세션은 `ADMIN_SESSION_SECRET`으로 서명한 HttpOnly 쿠키이며 8시간 뒤 만료된다. 요청마다 계정 상태를 다시 확인한다.
- 로그인 실패 한도(`src/lib/loginAttempts.ts`)는 백엔드 [로그인 시도 제한](../_docs/api/01-identity/login.md#로그인-시도-제한)과 같은 규칙·기본값이다: 같은 IP + 아이디(공백 제거·소문자) 15분 안 5회, 같은 IP 전체 20회. `src/lib/auth.ts`의 `signIn` 안에서 걸리므로 로그인 경로가 늘어도 빠지지 않는다. 비밀번호 확인 **전에** 시도를 먼저 세고(동시에 보낸 요청으로 한도를 넘을 수 없다), 성공하면 그 IP + 아이디 횟수를 지우며 성공은 IP 전체 횟수에도 넣지 않는다. DB 오류처럼 비밀번호 실패가 아닌 오류는 센 것을 되돌린다. 12자 미만 비밀번호는 실패로 센다. 빈 입력·100자 넘는 아이디는 세지 않는다. 없는 아이디와 틀린 비밀번호는 같은 문구다.
- 한도에 걸리면 비밀번호를 확인하지 않고 남은 시간을 분·초로 보여 준다: "로그인 시도가 너무 많아요. 14분 32초 뒤에 다시 시도해 주세요."(맞는 비밀번호도 마찬가지). 서버 로그에는 `Admin login attempt limit reached for client IP …`로 그 IP만 남긴다(아이디는 남기지 않음).
- 횟수는 관리자 프로세스 메모리에만 있다. 재시작하면 지워지고, 인스턴스를 여러 개 띄우면 인스턴스마다 따로 센다. 백엔드의 `REDIS_URL`은 관리자에 쓰지 않는다.
- 클라이언트 IP는 `ADMIN_TRUST_PROXY`로 정한다(`src/lib/clientIp.ts`). 값의 형식은 백엔드 `TRUST_PROXY`와 같지만 관리자와 백엔드가 서로 다른 프록시 뒤에 있을 수 있어 이름을 나눴다. 백엔드의 `TRUST_PROXY`는 읽지 않는다. 서버 액션은 접속한 상대 주소를 알 수 없고(Next 15부터 `request.ip`도 없다) Next는 요청에 `X-Forwarded-For`가 이미 있으면 그대로 두므로, 미설정이면 그 헤더를 믿지 않고 모든 접속을 한 IP로 센다. 그러면 IP 전체 한도 20회를 모든 사용자가 함께 쓰고, 누군가 운영자 아이디로 5회 틀리면 모든 운영자가 그 아이디로 15분간 못 들어온다. 그래서 **운영(`next start`, `NODE_ENV=production`)은 `ADMIN_TRUST_PROXY`가 없으면 서버가 시작하자마자 오류를 찍고 종료한다**(`src/instrumentation.ts`). `next dev`는 미설정으로 둬도 된다. 값은 [운영 배포 체크리스트](../back/README.md#운영-배포-체크리스트) 3번대로 넣고, 관리자 서버는 그 프록시를 거쳐서만 열리게 한다(직접 열리면 헤더를 위조할 수 있다). `X-Real-IP`는 읽지 않는다.

## 업로드

관리자 화면만으로 S3 업로드 → DB 저장 → 공개까지 끝난다. 수동 S3 업로드나 SQL은 필요 없다.

1. **준비(서버 액션 `prepareUpload`)**: 입력과 파일 정보(이름·형식·크기)를 검사하고 DB에서 제작사·장르·프로젝트·회차 번호를 확인한다. 작품·회차·이미지·영상 UUID와 저장 키를 정하고, 정한 내용을 `ADMIN_SESSION_SECRET`으로 서명한 토큰(2시간 유효)으로 브라우저에 준다. **PUT URL은 이 단계에서 만들지 않는다.** 올릴 파일 순서(작은 이미지 먼저, 영상 마지막)만 함께 준다.
2. **업로드(브라우저)**: 파일을 서버를 거치지 않고 S3에 직접 PUT한다(서버 액션 본문 한도 1MB). 파일마다 보내기 직전에 `createFileUploadUrl`을 불러 그 파일 1개의 presigned PUT URL(10분 유효, `Content-Type`·크기 고정)을 받는다. URL 유효시간이 10분이라 한꺼번에 받으면 뒤에 올리는 500MB 영상을 시작할 때 이미 만료될 수 있어, 파일별로 발급한다. 포스터·표지(WEBP)를 먼저 올리고 영상을 마지막에 올린다.
3. **저장(서버 액션 `saveUpload`)**: 같은 토큰이 이미 저장됐으면 새로 만들지 않고 그 작품을 그대로 돌려준다(저장 버튼을 두 번 눌러도 작품·회차는 하나). 그다음 `releaseAt`이 지금보다 과거인지 다시 확인하고(준비 시점 확인 + 업로드·재시도 사이에 지날 수 있다), 각 객체를 HeadObject로 확인(있는지, 크기, `Content-Type`)한 뒤 한 트랜잭션으로 `dramas`·`drama_genres`(새 프로젝트), `episodes`, `content_videos`(`EPISODE`·`FULL`·`display_order=1`), `content_images`(포스터 `DRAMA`·`POSTER`, 표지 `EPISODE`·`EPISODE_COVER`)를 넣는다.
4. **실패와 재시도**: 업로드나 저장이 실패해도 S3에 올라간 객체를 바로 지우지 않는다. 입력이 같으면 같은 plan 토큰으로 다시 저장하고, 이미 올라간 파일은 건너뛰고 실패한 파일만 다시 올린다. 입력을 고치면 새 plan이 시작된다. 준비·업로드 중에는 **업로드 취소**로 보내던 PUT을 멈출 수 있고(준비 요청은 끝난 직후 멈춘다), 취소 뒤에도 같은 규칙으로 이어서 올린다. 저장 단계는 취소할 수 없다.
5. **만료 뒤 정리**: 2시간이 지난 토큰은 업로드도 저장도 할 수 없다. 업로드 화면은 이 브라우저가 남긴 plan 토큰을 `localStorage`(`admin.uploadPlans`)에 두었다가, 만료된 토큰을 `abortUpload`로 서버에 넘겨 `discardExpiredUpload`가 지우게 한다. 이때도 `content_videos`·`content_images`의 저장된 행이 가리키는 객체는 지우지 않으므로, 이미 저장된 작품의 영상·이미지가 사라질 수 없다.

| 파일 | 허용 | 저장 키(`back/src/content/mediaStorage.ts`와 같음, `src/lib/mediaKeys.ts`) |
| --- | --- | --- |
| 포스터(새 프로젝트 필수) | WebP, 10MB 이하 | `dramas/{작품}/images/poster/{이미지}.webp` |
| 영상(필수) | MP4, 500MB 이하, 3시간 이하 | `dramas/{작품}/episodes/{회차}/videos/{영상}.mp4` |
| 표지(선택) | WebP, 10MB 이하 | `dramas/{작품}/episodes/{회차}/images/{이미지}.webp` |

- 저장 키 확장자가 `.webp`·`.mp4`로 정해져 있어 PNG·JPG는 받지 않는다(서버 변환 라이브러리를 들이지 않으려는 선택). WebP로 바꿔 올린다.
- 영상 길이(`duration_ms`)는 브라우저가 읽은 메타데이터다. 서버는 1ms 이상·3시간 이하 정수인지만 확인한다(서버에 ffprobe를 두지 않음).
- 상태는 `SCHEDULED`이고 `published_at`은 입력한 공개 예정 일시(KST)를 UTC로 바꾼 값이다. 앱 API는 `PUBLISHED`이면서 `published_at`이 지난 것만 내보낸다.
- 보내는 동안 입력과 파일 선택을 잠그고, 지금 올리는 파일의 진행률(%)을 따로 보여 준다. 탭을 닫거나 새로 고치면 브라우저가 한 번 묻고, 다른 화면으로 옮기면 보내던 업로드를 멈춘다.

## 공개·공개 취소·공개 중지

- 프로젝트 화면 **공개하기**: 영상(`FULL`)이 있는 `SCHEDULED` 캠페인을 `PUBLISHED`로 바꾸고, 프로젝트가 `SCHEDULED`이면 공개 회차가 생긴 뒤 함께 공개한다. 캠페인 화면 **공개하기**는 그 회차와 (아직 `SCHEDULED`인) 프로젝트를 공개한다.
- `published_at`은 바꾸지 않는다. 예정 일시 전에 공개하면 앱에는 그 시각부터 보인다.
- **공개 취소**는 `SCHEDULED`인 프로젝트(와 그 `SCHEDULED` 캠페인) 또는 캠페인을 `HIDDEN`으로 바꾼다. 행은 지우지 않는다. 이미 `PUBLISHED`인 행은 공개·취소 어느 쪽도 바꾸지 않는다.
- **공개 중지**(긴급 비공개)는 `PUBLISHED`인 것만 `HIDDEN`으로 바꾼다. 프로젝트 화면은 한 트랜잭션에서 프로젝트와 그 `PUBLISHED`·`SCHEDULED` 캠페인을 모두 숨기고, 캠페인 화면은 그 회차를 숨기고, 같은 트랜잭션에서 그 프로젝트에 `PUBLISHED` 회차가 하나도 남지 않으면 프로젝트도 `HIDDEN`으로 바꾼다(앱에 0화 작품이 남지 않게, 공개 때 프로젝트를 함께 여는 규칙의 반대). 숨긴 회차는 이미 구매한 사용자도 재생할 수 없다. 행·`published_at`·구매 기록은 지우거나 바꾸지 않는다. `HIDDEN`을 다시 공개하는 버튼은 없다.
- 예정 일시가 지난 `SCHEDULED` 행은 백엔드의 [콘텐츠 공개 예약](../back/README.md#콘텐츠-공개-예약) 명령이 같은 규칙으로 공개한다.

## 광고 보상

- 앱의 "광고 보고 {N}P 받기" 보상을 보여 주고 고친다. 코드(`AD_REWARD_DEFAULT` 등)는 바꿀 수 없다. 행은 백엔드 마이그레이션 `SeedAdRewardOffers20261205000000`이 넣는다.
- 보상 포인트는 1~10,000, 하루 횟수는 1~100 정수다(DB는 둘 다 0보다 커야 한다). 벗어나면 입력란 아래 오류로 거절한다.
- 보상마다 Android·iOS 보상형 광고 단위(`ad_unit_id_android`·`ad_unit_id_ios`)를 따로 넣는다. 앞뒤 공백을 지우고, 비우면 NULL이다. 값은 100자 이하 `ca-app-pub-숫자/숫자` 형식이어야 하며 앱 ID(`~` 포함)는 거절한다. 광고 단위가 빈 플랫폼의 앱에는 그 보상이 보이지 않으므로, 활성 보상인데 비어 있으면 입력란 아래에 경고를 띄운다(저장은 막지 않음).
- 저장은 서버 액션 `saveAdRewardOffer`(운영자 확인 → 입력 재검사 → 한 트랜잭션에서 `ad_reward_offers` 수정과 `ad_reward_offer_changes` 기록)이다. 기록에는 운영자 `users.id`, 보상 포인트·하루 횟수·활성 여부·광고 단위 두 개의 이전 값·새 값, 시각(`created_at`)이 남는다. 다섯 값 중 바뀐 값이 없으면 저장하지 않는다. 앱 API(`GET /me/ad-rewards`)에는 바로 반영된다.
- **AdMob 콘솔에서 그 광고 단위의 보상 수량을 이 보상의 `reward_points`와 같은 값으로 맞춘다.** SSV 보상 수량이 다르거나 다른 보상의 광고 단위로 들어온 완료는 백엔드가 지급을 거절한다. 입력한 광고 단위는 백엔드 환경 변수 `ADMOB_REWARDED_AD_UNIT_IDS`에도 있어야 지급된다. 화면 위 안내 문구도 같은 내용이다. 자세한 내용은 [백엔드 광고 보상 설정](../back/README.md#광고-보상-설정).

## 보호자 동의

- `/guardian-consents`는 실제 보호자 확인 절차를 거친 사용자를 운영자가 동의 완료(`GRANTED`)로 기록하는 화면이다. 규칙은 [백엔드 README](../back/README.md) 출시 배포 절차 2번을 따른다.
- 대상은 백엔드 `back/src/identity/guardianConsent.ts`와 같은 기준이다: 생년월일이 있고 KST 기준 만 14세 미만인 소비자 계정(운영자·파트너 제외). 생년월일이 없으면 나이를 모르므로 대상이 아니다(미리 `GRANTED`를 찍으면 나중에 동의 검사를 건너뛰게 된다).
- 사용자는 UUID로 찾거나, 동의 대기 목록(활성 계정 중 대상이면서 `NONE`·`PENDING`, `PENDING` 먼저·최근 가입 순 50명)에서 고른다. 대상이 아니거나 이미 `GRANTED`인 사용자는 기록 폼 대신 이유를 보여 주고, 서버 액션도 같은 규칙으로 거절한다.
- 증빙 메모(어떤 절차로 확인했는지)는 필수이며 앞뒤 공백을 뺀 1~500자다. 저장 전에 한 번 더 확인을 묻는다.
- 저장은 서버 액션 `grantConsent`(운영자 확인 → 입력 재검사 → 한 트랜잭션)다. ① 사용자 행을 읽어(잠금 없음, `peeka_admin`은 `users`에 칼럼 단위 UPDATE만 있어 `FOR UPDATE`에 기대지 않는다) 대상이 아니거나 이미 `GRANTED`면 거절 ② `UPDATE users`는 동의 칼럼 세 개만, 상태가 ①에서 읽은 값(`NONE`·`PENDING`)과 같을 때만 바꾸고(`WHERE uuid = ? AND guardian_consent_status = ?`) 바뀐 행이 1이 아니면 롤백 ③ `INSERT … SELECT`로 `guardian_consent_changes`에 사용자·운영자·이전 상태·`GRANTED`·증빙 메모를 넣고, 넣은 행이 1이 아니면 롤백한다. 동의를 되돌리는 기능은 없다.
- 화면 아래에 최근 기록 20건(시각·사용자·이전→새 상태·운영자·증빙 메모)을 보여 준다.

## 환경·실행

```powershell
npm --prefix admin ci
npm --prefix admin run dev
```

개발 주소는 `http://127.0.0.1:3001`이다. 백엔드가 3000을 쓰고, 같은 네트워크의 다른 기기에서 열리지 않게 127.0.0.1에만 연다. `admin/.env.local`을 만들어 아래 키를 채운다. 이 파일은 Git에 올리지 않는다.

| 설정 | 기준 |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_DATABASE` | 대상 MySQL 연결. 계정은 `root`가 아니라 admin 전용 최소 권한 계정을 쓴다([DB 계정](#db-계정)). `npm --prefix admin run dev`로 처음 띄울 때 `admin/.env.example`을 `admin/.env.local`로 복사해 채운다. 운영에서 `DB_USERNAME`이 `root`면 시작할 때 경고를 한 번 남긴다(동작은 그대로) |
| `ADMIN_SESSION_SECRET` | 로그인 쿠키와 업로드 토큰 서명 키. 32자 이상 무작위 값 |
| `AWS_REGION`, `S3_BUCKET` | 업로드 대상. 백엔드와 같은 값. S3 호환 저장소(Railway Bucket 등)는 선택 변수 `AWS_ENDPOINT_URL`을 함께 설정 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | 관리자 전용 IAM 사용자 키. 비우면 SDK 기본 자격 증명 체인(IAM 역할 등). 아래 권한만 준다 |
| `ADMIN_TRUST_PROXY` | 로그인 한도가 볼 클라이언트 IP. **운영 필수**: 관리자 앞단 프록시 수(로드밸런서 하나면 `1`) 또는 프록시 주소·대역 쉼표 목록(`loopback`, `linklocal`, `uniquelocal`, `10.0.0.0/8` 등). 운영에서 비거나 `false`·`0`·`true`이면 시작하지 않는다. `next dev`에서 비우면 `X-Forwarded-For`를 믿지 않고 모두 한 IP로 센다. 잘못된 대역은 첫 로그인에서 오류. 로컬에서 `next start`로 띄우거나 터널(cloudflared 등)로 열 때도 운영 모드이므로 넣는다(터널 하나면 `1`). [로그인](#로그인) 참고 |
| `LOGIN_MAX_FAILURES`, `LOGIN_IP_MAX_FAILURES`, `LOGIN_FAILURE_WINDOW_SECONDS` | 선택. 로그인 실패 한도. 기본 5회(IP+아이디)·20회(IP)·900초. 1 이상 정수 |

관리자 IAM 정책(버킷의 `dramas/*`만). HeadObject는 `s3:GetObject` 권한으로 동작하고, 실패 정리에 `s3:DeleteObject`가 필요하다. `s3:ListBucket`은 주지 않는다(없는 키 확인이 403으로 오며 코드가 "없음"으로 처리한다).

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::{버킷}/dramas/*"
    }
  ]
}
```

브라우저가 S3에 직접 PUT하므로 버킷 CORS에 관리자 origin을 넣어야 한다. 전체 JSON은 [백엔드 운영 배포 체크리스트](../back/README.md#운영-배포-체크리스트) 5번에 있다. 로컬 개발은 개발 버킷에 `http://127.0.0.1:3001`을 넣는다.

운영 빌드로 확인할 때:

```powershell
npm --prefix admin run build
npm --prefix admin run start
```

## 보안 헤더

`next.config.ts`의 `headers()`가 모든 경로에 붙인다.

| 헤더 | 값 |
| --- | --- |
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, script·style은 self + inline(Next 부트스트랩·하이드레이션), `img-src`·`media-src`·`connect-src`에 `https:`(S3 업로드·미리보기). `next dev`만 `'unsafe-eval'` 추가 |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |

관리자 화면은 다른 사이트에 끼워 넣지 않고, 바깥 스크립트·스타일을 쓰지 않는다. 브라우저가 S3로 직접 PUT하므로 `connect-src`에 `https:`를 둔다(버킷 호스트는 환경마다 달라 빌드 시점에 고정하지 않는다). 변경 시 `admin/tests/nextConfig.test.ts`가 헤더를 검사한다.

## DB 계정

admin은 Next.js에서 MySQL로 직접 SQL을 쓰므로 root 대신 admin이 읽고 쓰는 테이블만 권한을 가진 계정을 쓴다. 스키마(DDL)는 admin이 하지 않고 백엔드 마이그레이션이 소유하므로 DDL 권한은 주지 않는다.

```sql
CREATE USER 'peeka_admin'@'%' IDENTIFIED BY '<비밀번호>';
GRANT SELECT, INSERT, UPDATE ON aivideodb.dramas TO 'peeka_admin'@'%';
GRANT SELECT, INSERT ON aivideodb.drama_genres TO 'peeka_admin'@'%';
GRANT SELECT, INSERT, UPDATE ON aivideodb.episodes TO 'peeka_admin'@'%';
GRANT SELECT, INSERT ON aivideodb.content_videos TO 'peeka_admin'@'%';
GRANT SELECT, INSERT ON aivideodb.content_images TO 'peeka_admin'@'%';
GRANT SELECT ON aivideodb.production_companies TO 'peeka_admin'@'%';
GRANT SELECT ON aivideodb.genres TO 'peeka_admin'@'%';
GRANT SELECT ON aivideodb.users TO 'peeka_admin'@'%';
GRANT SELECT, UPDATE ON aivideodb.ad_reward_offers TO 'peeka_admin'@'%';
GRANT SELECT, INSERT ON aivideodb.ad_reward_offer_changes TO 'peeka_admin'@'%';
GRANT UPDATE (guardian_consent_status, guardian_consent_updated_at, updated_at) ON aivideodb.users TO 'peeka_admin'@'%';
GRANT SELECT, INSERT ON aivideodb.guardian_consent_changes TO 'peeka_admin'@'%';
```

이미 계정을 만든 환경은 마이그레이션 `AddAdUnitChangesAndGuardianConsentChanges20261208000000`을 돌린 뒤 마지막 두 줄만 추가로 실행한다(`guardian_consent_changes` 표가 먼저 있어야 GRANT가 된다). 확인: `SHOW GRANTS FOR 'peeka_admin'@'%';`

- `dramas`·`episodes`는 공개 전환(`UPDATE`)까지 admin이 한다. `content_videos`·`content_images`는 업로드 저장 때 넣기만 하고 고치지 않는다.
- `users`는 운영자 로그인·세션 확인과 변경 기록의 대상 확인에 읽는다. 쓰기는 보호자 동의 칼럼 세 개만 칼럼 단위로 허용한다(잔액·계정 유형·비밀번호 등은 못 바꾼다). 동의 처리 SQL과 트랜잭션 규칙은 [백엔드 README](../back/README.md)의 출시 배포 절차 2번을 따른다.
- `ad_reward_offers`의 광고 단위(`ad_unit_id_android`·`ad_unit_id_ios`)는 기존 표 단위 `UPDATE`로 바꿀 수 있다. 바꿀 때 `ad_reward_offer_changes`의 `previous_ad_unit_id_*`·`ad_unit_id_*`에 전후 값을 같이 넣는다(이 칼럼이 생기기 전 기록은 NULL).
- `ad_reward_offer_changes`·`guardian_consent_changes`는 기록을 넣기만 하고(고치거나 지우지 않음), 그 INSERT … SELECT가 `users`를 읽는다.
- 계정을 바꾸면 `admin/.env.local`의 `DB_USERNAME`·`DB_PASSWORD`만 고친다. 다른 환경 변수 이름과 동작은 그대로다.

## 테스트

```powershell
npm --prefix admin run lint
npm --prefix admin run test
npm --prefix admin run build
```

단위 테스트는 `admin/tests/`에 둔다.

## DB 준비

DB는 MySQL `root`로 한 번 만든다.

```sql
CREATE DATABASE IF NOT EXISTS aivideodb CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

테이블은 admin에서 만들지 않는다. 백엔드 마이그레이션이 스키마의 기준이다. 예시 작품·회차가 필요하면 백엔드 시드를 넣는다.

```powershell
npm --prefix back run build
npm --prefix back run db:migration:run
npm --prefix back run db:seed
```
