# Identity API

사용자 식별과 인증 API를 관리한다. 로그인·소셜 로그인은 사용자·포인트 요약과 Access/Refresh JWT를 발급하고, Refresh 회전 및 로그인 단위 폐기를 제공한다. 소셜 로그인으로 처음 가입한 사용자는 첫 이용 설정(약관·생년월일)을 저장한다.

- [POST /auth/login](login.md)
- [소셜 로그인: POST /auth/social/{provider}/authorize, POST /auth/social/{provider}, GET /auth/social/callback](social-login.md)
- [POST /me/onboarding](onboarding.md)
- [POST /auth/refresh](refresh.md)
- [POST /auth/logout](logout.md)
