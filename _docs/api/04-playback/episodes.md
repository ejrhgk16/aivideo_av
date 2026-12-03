# 회차 재생 API

## 회차 재생 URL

### GET /episodes/:episodeId/playback

공개 회차의 본편 영상 URL과 등록된 자막별 재생 URL을 반환한다.

#### Path parameter

| 이름 | 필수 | 타입 | 설명 |
| --- | --- | --- | --- |
| `episodeId` | 예 | string | 재생할 회차 UUID. 작품 상세 응답의 회차 `uuid` 값 사용 |

#### Query parameter

없음. 남아 있는 `userUuid` query 값은 무시되며 사용자를 선택하지 않는다.

#### 인증

선택적 JWT 인증이다. `Authorization` 헤더가 없으면 익명이고, 헤더가 있으면 유효한 Access JWT가 필요하다. Refresh token은 사용할 수 없다. 잘못된·빈 헤더, Refresh token, 만료 또는 변조된 Access는 `AUTH_INVALID_TOKEN`(401)이다.

#### 공개 및 재생 조건

- 요청의 `episodeId` UUID로 회차를 조회한 뒤 내부 숫자 키를 사용해 `episodes.drama_id = dramas.id`로 작품을 조인하고, `content_videos.content_type = 'EPISODE'`, `content_videos.content_id = episodes.id`, `content_videos.kind = 'FULL'`인 영상 행을 조인한다. 이 관계 컬럼은 모두 자동 증가 정수 키 비교다. `content_videos.content_id`는 다형성 참조이므로 대상 종류 조건도 함께 적용한다.
- 작품과 회차가 모두 `status = PUBLISHED`이고 `published_at`이 현재 시각 이하일 때만 URL을 발급한다.
- 해당 회차의 `contentType = EPISODE`, `kind = FULL` 영상 중 `displayOrder`가 가장 낮은 영상을 선택한다.
- 회차 가격이 0이면 익명 요청을 포함해 URL을 제공한다. 유료 회차는 검증된 JWT 사용자와 회차 내부 ID가 일치하는 entitlement가 있어야 한다.
- 공개 회차가 없으면 `404 Not Found`다. 공개된 유료 회차의 익명 요청은 `AUTH_INVALID_TOKEN`(401), 인증된 미구매 사용자는 `EPISODE_ACCESS_DENIED`(403)다.
- 영상이나 회차 또는 공개 작품이 없거나 공개 조건을 만족하지 않으면 `404 Not Found`를 반환한다.
- 위 공개·구매 권한 검사를 통과하면 실행 환경(`NODE_ENV`)과 관계없이 비공개 버킷 객체의 S3 GET 서명 URL을 발급하며 3600초 후 만료된다. 객체는 공개 ACL 없이 비공개로 두고 서명 URL로만 접근한다.
- 응답에는 성공·오류와 관계없이 `Cache-Control: no-store`를 설정한다. 서명 URL이 담긴 응답을 프록시·브라우저가 저장하지 않게 하기 위해서다.
- 서버의 `AWS_REGION`·`S3_BUCKET`이 없거나 AWS 자격 증명을 읽지 못하는 등 서명 URL을 만들 수 없으면 `HTTP_SERVICE_UNAVAILABLE`(503)이다. 원인은 서버 로그에만 남긴다(예: `Cannot sign media URL: S3_BUCKET is not set`, `Cannot sign media URL: AWS credentials unavailable`). 자격 증명 값과 SDK 오류 메시지는 로그·응답에 남기지 않는다.
- 자막 URL은 본편 영상과 같은 공개·구매 권한 검사를 통과한 뒤 발급한다. 회차에 자막이 없으면 `subtitles`는 빈 배열이다.
- URL을 발급한 요청마다 관리자 지표용 재생 세션을 하나 만들고 `playbackSessionId`로 돌려준다([재생 세션 ID 발급](../06-analytics/events.md#재생-세션-id-발급)). 서명 실패(503)를 포함한 오류 응답에서는 만들지 않는다. 같은 클라이언트 IP가 1분 안에 60개를 넘게 발급받으면 세션을 만들지 않고 `null`을 주며 URL은 그대로 발급한다. 프리뷰 재생 API는 세션을 만들지 않는다.

#### 200 Response

```json
{
  "url": "https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/...?...",
  "videoUuid": "00000004-0000-4000-8000-000000000101",
  "isSaved": false,
  "title": "첫 번째 이야기",
  "episodeNumber": 1,
  "durationMs": 420000,
  "playbackSessionId": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
  "subtitles": [
    {
      "languageCode": "en",
      "format": "SRT",
      "url": "https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/...?..."
    },
    {
      "languageCode": "ko",
      "format": "VTT",
      "url": "https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/...?..."
    }
  ]
}
```

`url`은 선택된 FULL 영상 S3 객체의 절대 서명 URL이며 3600초 후 만료된다.
`title`은 회차명이며, 회차명 데이터가 없으면 `null`이다. `episodeNumber`는 작품 내 회차 번호다.
`durationMs`는 선택된 `FULL` 영상의 재생 시간(밀리초)이다.
`videoUuid`는 선택된 FULL 영상의 공개 UUID다. `isSaved`는 선택적 JWT 사용자 저장 여부이며 익명 요청에서는 `false`다.
`title`과 `episodeNumber`는 `episodes`에서, `durationMs`와 서명에 사용하는 `storage_key`는 조인된 `content_videos` 행에서 가져온다. 작품 공개 여부는 조인된 `dramas` 행에서 확인한다.
`playbackSessionId`는 이 재생의 지표용 세션 UUID v4 또는 `null`(IP 발급 한도 초과)이다. 앱은 재생 이벤트([분석 이벤트 수집](../06-analytics/events.md))에만 쓰며 `null`이면 그 재생의 이벤트를 보내지 않는다. 세션 행에는 선택된 FULL 영상·회차·작품, `durationMs`, 선택적 JWT 사용자(익명은 NULL), 발급 시각이 저장된다.
`subtitles`는 `languageCode` 오름차순의 모든 등록 자막이며 각 항목은 `languageCode`, `format`(`VTT` 또는 `SRT`), `url`만 포함한다. 언어 코드는 저장된 값을 그대로 반환한다. 자막 UUID·내부 ID·`storage_key`는 반환하지 않는다. 각 자막 URL도 본편과 같은 비공개 버킷 객체의 S3 GET 서명 URL이며 3600초 후 만료된다. 조회는 회차 내부 숫자 ID로 연결하고, 공개 및 구매 권한 검사에 실패하면 자막 URL을 반환하지 않는다.

#### 401 Response

공개된 유료 회차의 익명 요청 또는 Access JWT 검증 실패에 반환한다. 인증 오류 형식은 `{ errorCode, errorName, statusCode, timestamp, path }`다.

```json
{
  "errorCode": "AUTH_INVALID_TOKEN",
  "errorName": "InvalidToken",
  "statusCode": 401,
  "timestamp": "2026-10-29T00:00:00.000Z",
  "path": "/episodes/00000004-0000-4000-8000-000000000003/playback"
}
```

#### 403 Response

권한이 없는 유료 회차는 S3 URL을 발급하지 않고 아래 오류를 반환한다.

```json
{
  "errorCode": "EPISODE_ACCESS_DENIED",
  "errorName": "EpisodeAccessDenied",
  "statusCode": 403,
  "timestamp": "2026-10-28T00:00:00.000Z",
  "path": "/episodes/00000004-0000-4000-8000-000000000003/playback"
}
```

#### 503 Response

서명 URL을 만들 수 없는 서버 설정·자격 증명 문제다. 클라이언트 입력과 무관하며 원인은 서버 로그로 확인한다.

```json
{
  "errorCode": "HTTP_SERVICE_UNAVAILABLE",
  "errorName": "SERVICE_UNAVAILABLE",
  "statusCode": 503,
  "timestamp": "2026-12-03T00:00:00.000Z",
  "path": "/episodes/00000004-0000-4000-8000-000000000001/playback"
}
```

회차 재생 endpoint의 모든 오류는 `{ errorCode, errorName, statusCode, timestamp, path }`의 공통 형식이다. 업무 오류는 기존 업무 코드를 유지하며, 유효하지 않은 입력·찾을 수 없는 리소스는 `HTTP_BAD_REQUEST`(400) 또는 `HTTP_NOT_FOUND`(404)를 사용한다.

로컬 회차 영상 파일 API `GET /media/videos/episodes/:episodeId`는 제거했다. 프리뷰 영상은 [작품 API 정의](../02-content/dramas.md#프리뷰-재생-api)의 프리뷰 재생 API를 사용한다.

프리뷰 재생 API는 선택적 JWT 인증을 사용한다. Authorization 헤더가 없으면 익명으로 처리하고 저장 여부는 `false`이며, 유효하지 않은 헤더는 `AUTH_INVALID_TOKEN`(401)이다. 프리뷰 재생에 구매 entitlement는 필요하지 않다. 전체 인증 규칙은 [전체 인증 방식](../00-overview/authentication.md#제품-api-인증)을 따른다.
