# Architecture

Application structure, ownership, and dependency boundaries. Installation, execution, tests, and operations are maintained in the [frontend README](../front/README.md) and [backend README](../back/README.md).

```text
front (Expo / React Native) ── HTTP API ──> back (NestJS)
admin (Next.js) ── SQL ──> shared MySQL <── back (schema owner)
```

## Frontend — `front/`

| Path | Responsibility |
| --- | --- |
| `src/app/` | Expo Router routes and navigators. |
| `src/screens/` | Screen UI and local state. |
| `src/components/` | Reusable UI components. |
| `src/common/` | Shared HTTP, storage, environment, theme, and utilities. |
| `src/common/theme/tokens.ts`, `theme.ts` | PEEKA design tokens (light white / dark ink palettes, purple only for the selected chip, selected tab and primary button; yellow only for the point coin; type sizes, spacing, radius) and the hooks (`useColors`, `createThemedStyles`, `useToggleColorScheme`) that pick the palette from the in-app choice or, by default, the device color scheme. Screens use these instead of hard-coded colors. |
| `src/common/theme/ThemeProvider.tsx`, `src/common/storage/themePreferenceStorage*.ts` | Root owner of the light/dark choice and its persistence (native SecureStore, web localStorage). |
| `src/features/` | Feature state, API calls, and response types in `*Responses.ts`. |
| `src/features/auth/authAge.ts` | Pure KST birth-date validation and age calculation for the auth screens. |
| `src/features/auth/socialLogin.ts` | Social login API calls, PKCE generation, and callback state check. |
| `src/features/auth/socialLoginFlow.ts`, `socialLoginFlow.web.ts` | Platform login flow: native `expo-web-browser` auth session via the API bounce; web full-page redirect with the pending attempt in sessionStorage. |
| `src/features/auth/onboarding.ts` | First-use setup API call and the terms versions shown on screen. |
| `src/features/economy/adRewards.ts`, `useAdReward.ts` | Balance and rewarded-ad API calls; the hook runs claim start → ad → completion (retrying while the server waits for AdMob SSV) and writes the new balance to `UserProvider`. Used by the points screen, the unlock dialog, and the episode end card. |
| `src/features/economy/adRewardPlayer.ts`, `adRewardPlayer.native.ts` | `AdRewardPlayer` abstraction: Google Mobile Ads rewarded ad with SSV options in native builds, a development-only 5-second simulation on web/Expo Go, none in production web. |
| `app.config.ts` | Dynamic Expo config on top of `app.json`: AdMob app ids for the `react-native-google-mobile-ads` plugin from `ADMOB_*_APP_ID` (Google sample ids when empty). |
| `src/features/analytics/` | Admin-metrics collection: `installId.ts` (random install UUID, SecureStore/localStorage via `common/storage/installIdStorage*.ts`), `analyticsQueue.ts` (app-wide in-memory batch queue for `POST /analytics/events`, 12s/background/playback-end flush, retry with backoff), `playbackAnalytics.ts` (pure per-session tracker: start, 10s progress, end, watched time, furthest contiguous reach). Wired only into `screens/playbackScreen_episode.tsx`. |
| `src/features/drama/resumePoint.ts` | Pure start/resume rule shared by the home hero, the 빼꼼 feed, and the preview player: which episode the primary button opens and its label ("1화 무료로 보기", "8화 이어보기", "9화 보기", "24화 다시 보기"). |
| `src/screens/AuthLoginScreen.tsx`, `AuthCallbackScreen.tsx`, `AuthOnboardingScreen.tsx` | Google/Kakao/Naver login, the web provider return point (`/auth/callback`), and first-use terms/birth-date setup saved through the API. Login and callback always use the dark poster backdrop (`AuthBackdrop` in `components/authUi.tsx`); the login backdrop shows posters from the first catalog page and stays usable when that request fails. |
| `assets/` | Static images, icons, fonts, and licenses. |
| `assets/images/peeka/` | PEEKA mascot images, one file per slot (`logo`, `strip`, `loading`, `loading-egg`, `empty`, `locked`), rendered through `Peeka` in `components/ui.tsx`. |
| `assets/images/auth/` | Kakao, Naver, and Google brand logos for the login provider buttons (brand colors, not app tokens). |
| `tests/` | Frontend test suites, shared setup, and test support. |
| `scripts/test-front.cjs` | Frontend test entry point. |
| `jest.config.cjs` | Jest/Expo test configuration. |

Frontend state ownership is defined in the [frontend README](../front/README.md#전역-상태).

## Backend — `back/`

| Path | Responsibility |
| --- | --- |
| `src/{domain}/` | Domain modules, controllers, and services. |
| `src/{domain}/entities/` | Domain TypeORM entities. |
| `src/{domain}/*Responses.ts` | Public response types, separate from entities and query rows. |
| `src/identity/` | User identity, JWT authentication, and login sessions. |
| `src/identity/passwordHash.ts` | scrypt hash/verify for `users.password` (`scrypt$N$r$p$salt$hash`); `admin/src/lib/password.ts` repeats the verify half. |
| `src/identity/loginAttemptLimiter.ts` | Failed password login counter (IP + loginId, IP) behind `POST /auth/login` 429; Redis when `REDIS_URL` is set, otherwise memory. |
| `src/identity/socialProviders.ts` | Google/Kakao/Naver authorize URLs, code exchange and profile id lookup, provider mode (real keys, development mock, unavailable), redirect allow-list. |
| `src/identity/socialLoginService.ts`, `socialLoginController.ts` | Signed state, social account upsert (`user_social_accounts`, one account per provider), token issue via `TokenService`, native callback bounce, development mock consent page. |
| `src/identity/onboardingService.ts`, `onboardingController.ts` | First-use setup: required terms versions (`user_terms_agreements`) and birth date on `users`. |
| `src/playback/` | Playback access, saved videos, watch progress, and history. |
| `src/analytics/` | Admin-metrics collection. `playbackSessionService.ts` issues `playback_sessions` rows for the episode playback API (per-IP issue limit → `null`); `analyticsEventController.ts`/`analyticsEvents.ts`/`analyticsEventService.ts` validate, clock-correct, rate-limit, and apply `POST /analytics/events` to session rows; `dailyAggregation.ts` (pure view rules) and `analyticsDailyJob.ts` build `episode_daily_stats`/`episode_daily_reach` and delete 90-day-old raw rows under a MySQL named lock; `analyticsDaily.ts` is the CLI an external scheduler runs at 00:10 KST (no in-process timer). |
| `src/common/http/clientIp.ts` | `TRUST_PROXY` → Express `trust proxy`, and the client IP used by the rate limits. |
| `src/common/http/rateLimitStore.ts` | Fixed-window counter store behind every rate limit: memory, or Redis (one Lua script per operation, memory fallback while Redis fails) chosen by `createRateLimitStore`. Only the login limit passes `REDIS_URL`; `src/analytics/fixedWindowLimiter.ts` (playback session issue, analytics events) uses memory. |
| `src/economy/pointService.ts`, `pointController.ts` | Balance (`GET /me/points`), point ledger history, and single episode purchase under a wallet row lock. |
| `src/economy/adRewardService.ts`, `adRewardController.ts` | Rewarded-ad offers, claim start, client completion, and the public AdMob SSV callback. Grants (`AD_REWARD` ledger, wallet, claim `COMPLETED`) happen in one transaction under the wallet lock; `decideCompletion` is the pure rule. |
| `src/economy/adRewardVerifier.ts` | Who may confirm an ad view (`AD_REWARD_PROVIDER`): AdMob SSV signature verification with cached Google keys, or the development-only verifier that lets client completion grant. Rejects AdMob app ids in `ADMOB_REWARDED_AD_UNIT_IDS` at startup. |
| `src/economy/entities/adRewardOfferChange.entity.ts` | Schema of `ad_reward_offer_changes`, the admin's append-only offer edit log including ad unit before/after (back owns the table; only admin writes it). Offers themselves are inserted by the `SeedAdRewardOffers` migration. |
| `src/identity/entities/guardianConsentChange.entity.ts` | Schema of `guardian_consent_changes`, the append-only log of operator guardian consent decisions (who, when, from/to status, evidence note). Back owns the table; only admin writes it, in one transaction with the `users` consent columns (`back/README.md`). |
| `src/common/entities/` | Shared persistence base entities. |
| `src/common/error/` | Shared errors and application-wide HTTP exception mapping. |
| `src/common/pagination/` | Page parsing, offset/lookahead, and page responses; domains own sizes and queries. |
| `src/common/runtimeEnv.ts` | The only `NODE_ENV` interpretation: unset is production; development-only behavior needs an explicit `development`. `assertProductionConfig` (called first in `main.ts`, not by CLIs) refuses to start the HTTP server outside development/test without `TRUST_PROXY`. |
| `src/common/database/` | DB configuration, entity registry, CLI DataSource, migrations, development seed, and the plaintext password hashing command (`hashPasswords.ts`). |
| `src/content/mediaStorage.ts` | Media storage-key construction. `admin/src/lib/mediaKeys.ts` repeats the poster, episode cover, and FULL video keys. |
| `src/content/publishDue.ts` | CLI an external scheduler runs every minute: under a MySQL named lock, publishes `SCHEDULED` episodes (with a FULL video) and dramas (with a visible published episode) whose `published_at` has passed. Same rule as `admin/src/lib/publish.ts`; never changes `published_at` or non-`SCHEDULED` rows. |
| `scripts/developmentEnv.mjs` | Cross-platform npm script wrapper that defaults `NODE_ENV=development` for local dev/test commands. |
| `test/api/` | Postman HTTP suites and owned fixture/lock support. |
| `test/unit/` | Internal rules and boundaries that HTTP cannot reproduce safely. |

## Admin — `admin/`

Operator web app (Next.js App Router). It reads and writes the same MySQL database as `back/` directly with `mysql2`, but does not own the schema; tables and migrations stay in `back/`. Setup and execution are in the [admin README](../admin/README.md).

| Path | Responsibility |
| --- | --- |
| `src/app/` | App Router routes and server actions: login, project list, project/campaign dashboards with publish/cancel, upload, ad reward offers. |
| `src/components/` | Shared admin UI, tables, and charts. |
| `src/lib/db.ts` | MySQL connection pool. |
| `src/lib/auth.ts`, `session.ts`, `password.ts` | Operator login against the hashed `users.password` and signed session cookie. |
| `src/lib/loginAttempts.ts`, `clientIp.ts` | In-memory login failure limit (same rules and limit env as the backend limiter), applied inside `signIn`, keyed by the client IP that `ADMIN_TRUST_PROXY` allows to be read from `X-Forwarded-For`. |
| `src/instrumentation.ts` | Server start check: in production the admin exits without `ADMIN_TRUST_PROXY`. |
| `src/lib/catalog.ts` | Drama/episode catalog reads. |
| `src/lib/uploadValidation.ts` | Upload form rules shared by the browser and server actions (fields, WebP/MP4 type and size, duration sanity). |
| `src/lib/upload.ts`, `uploadPlan.ts`, `mediaKeys.ts`, `storage.ts` | Upload flow: plan UUIDs/storage keys and a signed plan token, presigned S3 PUT URLs (the browser uploads directly), HeadObject checks, one transaction inserting `SCHEDULED` dramas/episodes with `content_videos`/`content_images`, and deletion of unreferenced objects on failure. |
| `src/lib/adRewards.ts`, `adRewardValidation.ts`, `src/app/(admin)/ad-rewards/` | Ad reward offer screen: list, edit reward points/daily limit/active flag (code fixed) with shared input bounds, and one transaction that updates `ad_reward_offers` and appends `ad_reward_offer_changes`. |
| `src/lib/publish.ts`, `src/components/StatusActions.tsx` | Publish and cancel (`HIDDEN`) buttons on the project and campaign screens; only `SCHEDULED` rows change. |
| `src/lib/metrics.ts`, `sampleMetrics.ts` | Metric math and generated sample metrics. The back analytics daily tables (`episode_daily_stats`, `episode_daily_reach`) exist since analytics phase 1 but the admin screens do not read them yet. |
| `tests/` | Vitest unit tests. |

## Documentation and tooling

`auth-prototype/` preserves the `front/` source from `ai/app-auth` at commit `0f10df4c180a8b613cb4dd07d3d85d616e2d3ea7` as a standalone reference. It is separate from the active `front/` application; usage is documented in `front/README.md`.

The active `front/` app owns the `/auth/login`, `/auth/callback`, and `/auth/onboarding` routes, with no separate signup entry. Provider buttons run the server-side authorization code flow; first login creates a member and opens first-use setup, which is saved with `POST /me/onboarding`. Without provider keys the development backend serves a mock consent page. The existing `/login` route remains the development auto-login entry point.

| Path | Responsibility |
| --- | --- |
| `AGENTS.md` | Project-wide agent instructions. |
| `_docs/api/` | REST contracts and shared API rules. |
| `front/README.md` | Frontend environment, execution, and tests. |
| `back/README.md` | Backend environment, execution, database operations, and tests. |
| `_docs/AI_DRAMA_data_model/` | Table and domain definitions. |
| `_docs/plans/` | Plan catalog, per-plan task state, and human-readable task instructions. |
| `_docs/handoff/backend-todo.md` | Backend work the PEEKA screens left as placeholders, metric collection order, and open review items. |
| `.agents/skills/` | Project workflow skills. |
| `.codex/agents/` | Task and child agent definitions. |
| `.codex/hooks.json`, `.codex/hooks/` | Hook registration and task/file/command/result guards. |
| `tools/harness/` | Harness CLI and tooling tests. |
| `.github/workflows/ci.yml` | GitHub Actions: back/admin/front checks on push (main, dev) and pull requests, plus a non-blocking back API suite job. |

## Boundaries

- Frontend and backend own independent package.json/lockfiles and response types; neither imports the other's source.
- `admin/` owns its own package.json/lockfile, imports no `front/` or `back/` source, and never creates or migrates tables.
- `web-prototype/` is a preserved standalone reference, excluded from active app and Harness work.
- Backend module direction for analytics: `content` imports `analytics` (`PlaybackSessionService`) to issue a session from the episode playback API; `analytics` imports only `identity` (optional JWT guard) and never imports `content` — it stores content ids, not entities. Daily aggregation runs outside the Nest app as a CLI.
