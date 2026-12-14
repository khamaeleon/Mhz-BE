# 어드민 모바일 미리보기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 어드민 로그인 후 어느 탭에서든 왼쪽에 휴대폰 틀로 웹 앱을 띄우고, 저장할 때마다 새로 불러와 '저장된 모습'을 보여 준다.

**Architecture:** MHz-FE 웹 앱에 `?preview=1` 미리보기 모드(스플래시·시작 광고·자동 재생 생략, API 캐시 없음, 어드민의 postMessage 로 LIVE 대카테고리 전환)를 넣는다. MHz-BE 어드민은 CSP 에 웹 앱 주소를 frame-src 로 허용하고, page.html 왼쪽 고정 열에 iframe 을 두며 `api()` 의 쓰기 요청 성공 시 iframe 을 새로고침한다.

**Tech Stack:** Expo Router 웹(React Native Web, zustand), Fastify, 의존성 없는 단일 HTML 어드민, node --test.

**Spec:** `MHz-BE/docs/superpowers/specs/2026-12-14-admin-mobile-preview-design.md`

## Global Constraints
- 미리보기는 **저장된 값만** 보여 준다. 저장 전 값은 다루지 않는다.
- 왼쪽 고정, 로그인 후 **모든 탭**에서 보인다. 로그인 화면에서는 숨긴다.
- 미리보기 모드는 웹(`Platform.OS === 'web'`)에서만. iOS·Android 동작은 바뀌지 않는다.
- 미리보기 안에서 소리는 사용자가 직접 누를 때만.
- 웹 앱 기본 주소 `https://mhz.adpilot.co.kr`, 서버 `.env` 의 `WEB_APP_URL` 로 바꿀 수 있다.
- MHz-FE 파일명에 `.web`·`.native` 를 붙이지 않는다. 주석·커밋 메시지는 한국어.

## Review Focus
- 다른 사이트에서 보낸 postMessage → 무시해야 한다(origin 이 어드민 주소가 아니면). Task 1 테스트로 고정.
- 잘못된 `group` 값(`?group=xx`, 메시지 `{group:1}`) → 무시하고 기본 대카테고리. Task 1 테스트로 고정.
- 연속 저장(채널 스위치 여러 번) → 새로고침은 마지막 저장 0.8초 뒤 한 번. Task 4 브라우저 확인.
- `WEB_APP_URL` 이 비었거나 잘못된 주소 → 기본 주소로, CSP 가 깨지지 않게. Task 3 테스트로 고정.
- 좁은 창(1100px 미만) → 미리보기가 내용을 가리지 않는다. Task 4 브라우저 확인.

---

### Task 1: MHz-FE 미리보기 값 해석 (순수 함수)

**Files:**
- Create: `MHz-FE/src/previewParams.ts` (react-native import 없음 — node 테스트용)
- Test: `MHz-FE/tests/preview.test.ts`

**Interfaces:**
- Produces: `parsePreview(search: string): { enabled: boolean; group: 'radio' | 'music' | 'ai' | null }`
- Produces: `parsePreviewMessage(data: unknown, origin: string, allowedOrigin: string): 'radio' | 'music' | 'ai' | null`

- [ ] **Step 1: 실패하는 테스트**
```ts
test('preview=1 과 group 을 읽는다', () => {
  assert.deepEqual(parsePreview('?preview=1&group=music'), { enabled: true, group: 'music' });
  assert.deepEqual(parsePreview('?preview=1&group=xx'), { enabled: true, group: null });
  assert.deepEqual(parsePreview(''), { enabled: false, group: null });
});
test('어드민 주소에서 온 올바른 메시지만 받는다', () => {
  const A = 'https://mhz.api.adpilot.co.kr';
  assert.equal(parsePreviewMessage({ type: 'mhz-preview', group: 'ai' }, A, A), 'ai');
  assert.equal(parsePreviewMessage({ type: 'mhz-preview', group: 'ai' }, 'https://evil.example', A), null);
  assert.equal(parsePreviewMessage({ type: 'mhz-preview', group: 1 }, A, A), null);
  assert.equal(parsePreviewMessage('x', A, A), null);
});
```
- [ ] **Step 2:** `cd MHz-FE && npm test` → 모듈 없음으로 FAIL
- [ ] **Step 3:** `src/previewParams.ts` 구현 (`URLSearchParams`, group 은 세 값만 허용)
- [ ] **Step 4:** `npm test` → PASS

### Task 2: MHz-FE 미리보기 모드 연결

**Files:**
- Create: `MHz-FE/src/preview.ts`
- Modify: `MHz-FE/app/_layout.tsx`, `MHz-FE/src/api/client.ts`, `MHz-FE/app/(tabs)/index.tsx`, `MHz-FE/CLAUDE.md`

**Interfaces:**
- Consumes: Task 1 의 `parsePreview`, `parsePreviewMessage`
- Produces: `isPreview: boolean` (웹 + `?preview=1`, 앱 시작 때 한 번 읽음), `usePreviewGroup(): Group | null` (zustand, 초기값 = 주소의 group), `startPreviewListener(): void` (window message → 저장소, 허용 origin = `new URL(API_URL).origin`)

- [ ] **Step 1:** `src/preview.ts` 작성 (위 인터페이스)
- [ ] **Step 2:** `_layout.tsx` — `isPreview` 면 스플래시 타이머·`playLaunchAudioAd`·자동 재생을 건너뛰고 바로 `hideSplash()`, `startPreviewListener()` 호출
- [ ] **Step 3:** `client.ts` `apiGet` — `isPreview` 면 `fetch(..., { cache: 'no-store' })`
- [ ] **Step 4:** `(tabs)/index.tsx` — `usePreviewGroup()` 값이 바뀌면 `setGroup` (null 이면 그대로)
- [ ] **Step 5:** `npx tsc --noEmit` 통과, `npm test` 통과
- [ ] **Step 6:** 웹 export 후 `/?preview=1&group=music` 접속 → 스플래시·소리 없이 LIVE 뮤직이 바로 보임, 콘솔에서 `postMessage({type:'mhz-preview',group:'ai'}, '*')` 는 origin 이 달라 무시됨
- [ ] **Step 7:** Android export → track-player·AdMob 그대로, `npx tsc` 통과. CLAUDE.md 에 한 줄

### Task 3: MHz-BE 어드민 CSP·웹 앱 주소

**Files:**
- Modify: `MHz-BE/src/admin/routes.js`, `MHz-BE/.env.example`
- Test: `MHz-BE/test/admin-preview.test.js`

**Interfaces:**
- Produces: `export function webAppOrigin(value: string | undefined): string` (http/https 주소면 그 origin, 아니면 `https://mhz.adpilot.co.kr`), `export function adminCsp(webOrigin: string): string` (기존 CSP + `frame-src <webOrigin>`)
- 페이지에는 `<meta name="mhz-web-app" content="<origin>">` 로 넘긴다(HTML 에 치환).

- [ ] **Step 1: 실패하는 테스트**
```js
test('웹 앱 주소', () => {
  assert.equal(webAppOrigin(undefined), 'https://mhz.adpilot.co.kr');
  assert.equal(webAppOrigin('javascript:alert(1)'), 'https://mhz.adpilot.co.kr');
  assert.equal(webAppOrigin('http://localhost:8765/x'), 'http://localhost:8765');
});
test('CSP 는 웹 앱만 iframe 으로 허용', () => {
  const csp = adminCsp('https://mhz.adpilot.co.kr');
  assert.match(csp, /frame-src https:\/\/mhz\.adpilot\.co\.kr(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
});
```
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 구현, 기존 CSP 문자열을 `adminCsp()` 로 교체, `.env.example` 에 `WEB_APP_URL=` 설명
- [ ] **Step 4:** `npm test` → PASS

### Task 4: MHz-BE 어드민 왼쪽 휴대폰 미리보기

**Files:**
- Modify: `MHz-BE/src/admin/page.html`, `MHz-BE/CLAUDE.md`

**Interfaces:**
- Consumes: Task 3 의 meta `mhz-web-app`, Task 2 의 `?preview=1&group=` 과 메시지 `{type:'mhz-preview', group}`

- [ ] **Step 1:** 로그인 후 레이아웃: 왼쪽 고정 열(휴대폰 틀 390×844 비율, 높이에 맞게 축소, 둥근 모서리) + 오른쪽 기존 `main`. 틀 위 '새로고침'·'새 창' 버튼. 1100px 미만이면 위쪽에 접힌 상태로
- [ ] **Step 2:** `api()` 에서 method 가 GET 이 아니고 성공이면 `schedulePreviewReload()` (0.8초 디바운스, 주소에 현재 group 유지)
- [ ] **Step 3:** `selectTab()` 에서 하위 탭 channels→radio, music→music, youtube→ai 면 iframe 에 postMessage(대상 origin = 웹 앱 origin)
- [ ] **Step 4:** 로컬 확인: MHz-BE(`WEB_APP_URL=http://localhost:8765`, `ADMIN_PASSWORD`) + 웹 export 정적 서버. 로그인 → 왼쪽 미리보기, 탭 바꿔도 유지, 뮤직 채널 탭 → 앱 뮤직으로, 저장(DB 없으면 실패하는 요청은 새로고침 안 함 확인), 좁은 창 배치
- [ ] **Step 5:** CLAUDE.md 에 한 줄
