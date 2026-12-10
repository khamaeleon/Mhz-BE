# 뮤직 탭 1단계 (테마별 AI 음악) Implementation Plan

> **보류 (2026-12-10):** 사용자 결정으로 뮤직 탭은 먼저 인라이브 인스테이션 24시간 방송으로 만들었다(MHz-FE `src/data/musicChannels.ts`). 직접 확보한 AI 음악 카탈로그(이 계획)와 Mubert 는 나중에 다시 검토한다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 라디오 앱에 '뮤직' 탭을 추가한다. 우리 저장소(S3·CloudFront)에 올린 AI 음악을 테마(상황·무드·장르·시간대)별로 이어서 들을 수 있게 하고, 2단계 AI 차트에 쓸 재생 기록을 쌓는다.

**Architecture:** MHz-BE에 곡·테마·재생 기록 테이블과 `/music/*` API를 추가한다. 곡 파일은 S3+CloudFront에 두고, 앱은 그 주소에서 바로 받는다("오디오는 서버를 거치지 않는다" 원칙 유지). MHz-FE는 기존 오디오 엔진에 '큐 재생'을 추가하고, controller가 `mode: 'radio' | 'music'`으로 라디오와 음악을 나눠 다룬다. 테마를 재생하면 곡 목록을 track-player 큐에 넣고 반복 재생해서 라디오처럼 끊기지 않게 한다.

**Tech Stack:** Node 20+ / Fastify 5 / PostgreSQL 17 (`node:test` 사용, 새 의존성 없음) · Expo 58 / React Native / expo-router / react-native-track-player 4.1.2 / zustand

**Spec:** 이 문서의 '설계 요약'이 스펙이다. 배경 조사는 2026-12-10 대화에서 했다(Mubert·Suno·ElevenLabs·Lyria·Jamendo·Epidemic 비교).

## 설계 요약

- **Mubert 실시간 스트리밍은 쓰지 않는다.** 스트리밍 분량이 전체 사용자 합계로 월 5,000분(Startup $199)·30,000분(Startup+ $499)이라 라디오 앱 규모에 맞지 않는다. 대신 **미리 만든 곡을 우리 CDN에 올려 재생**한다. 곡을 어디서 만들지(Mubert 트랙 생성, Suno Pro/Premier, ElevenLabs 등)는 코드와 상관없고, `source`·`license_note` 열에 기록한다.
- 화면: 하단 탭 `LIVE | 편성 | 뮤직 | 마이`. 뮤직 탭은 테마 묶음(상황/무드/장르/시간대) 칩과 테마 카드 → 테마 화면(곡 목록·전체 재생) → 음악 플레이어 화면.
- 곡이 하나도 없는 테마는 API가 내려 주지 않는다.
- 재생 기록: 기기마다 임의 ID(로그인 없음)를 만들어 해시해서 저장한다. 같은 기기·같은 곡·같은 날(KST)은 한 줄로 묶고, 가장 오래 들은 초를 남긴다. 2단계 차트는 30초 이상 들은 재생만 센다.
- 이번 범위 밖(2단계 이후): AI 차트 화면·집계, 음악 재생 전 오디오 광고, 어드민에서 곡 관리, 음악 자동 재생, 오프라인 저장.

## 사전 준비 (코드 밖, 사람이 할 일)

1. **라이선스 서면 확인:** 쓰려는 곡 출처에 "구독형·광고형 모바일 앱에서 최종 사용자에게 스트리밍"이 허용되는지 서면으로 받는다. Mubert는 Startup에 서브라이선스가 없고 Startup+($499/월)부터 있다. 생성 링크는 15분 뒤 만료되므로 받자마자 우리 저장소로 옮겨야 한다.
2. **S3 버킷 + CloudFront 배포:** 버킷은 비공개, OAC로 CloudFront만 읽게 한다. https 도메인(예: `music.mhz.adpilot.co.kr`, ACM 인증서는 us-east-1). 파일 경로는 `tracks/<파일명>.mp3`, `covers/<파일명>.jpg`.
3. **시험용 곡 10~20개:** mp3 128kbps 이상, 곡 길이(초)와 제목을 알고 있을 것.

## Global Constraints

- 답변·커밋 메시지·주석은 한국어.
- BE 스키마 변경은 `db/migrations/`에 새 번호 파일로만 추가한다(기존 파일 수정 금지). 이번 파일은 `007_music.sql`.
- 비밀값은 `.env`에만 둔다. 커밋하지 않는다.
- 오디오 URL은 https만 쓴다(iOS ATS).
- FE 오디오는 `src/player/engine.ts`를 통해서만 다룬다. track-player는 `engine.trackplayer.ts`·`service.ts`·`index.js` 밖에서 import하지 않는다.
- FE 파일명에 `.native` `.ios` `.android` `.web`을 붙이지 않는다.
- 탭 화면에서 `usePathname`을 쓰지 않는다.
- RN 0.88에는 `StyleSheet.absoluteFillObject`가 없다. `StyleSheet.absoluteFill`만 쓴다.
- 테마는 다크만.

## Review Focus

1. **음악 재생 중 LIVE 화면:** 라디오 카드·상단 카드가 '재생 중(ON AIR·이퀄라이저)'으로 보이면 안 된다. 마지막 라디오 채널은 일시정지 상태로 보여야 한다. → Task 7 Step 6에서 확인.
2. **잠금화면·알림의 이전/다음/재생:** 음악 모드에서는 라디오 채널이 아니라 곡을 넘겨야 한다. 일시정지 뒤 재생은 처음 곡부터가 아니라 그 자리에서 이어야 한다. → Task 7 Step 6.
3. **음악 재생 중 라디오 채널 선택:** 큐는 사라지고 라디오만 나와야 하며, 듣던 곡의 재생 기록이 전송돼야 한다. → Task 7 Step 6.
4. **'셀룰러 데이터로 재생' 꺼짐:** 음악도 라디오와 똑같이 막히고 안내가 떠야 한다. → Task 7 Step 6.
5. **CDN의 곡 하나가 404이거나 깨짐:** 한 번 다시 시도한 뒤 다음 곡으로 넘어가고, 모든 곡이 실패하면 멈추고 오류를 보여 줘야 한다(무한 반복 금지). → Task 5 `errorAction` 테스트, Task 7 Step 6.

---

## 파일 구조

**MHz-BE**
- Create `db/migrations/007_music.sql` — 테마·곡·연결·재생 기록 테이블, 초기 테마 17개
- Create `src/music/validate.js` — 요청 값 검사(순수 함수)
- Create `src/music/routes.js` — `/music/*` 라우트. `query` 함수를 주입받아 테스트에서 가짜 DB를 쓸 수 있게 한다
- Modify `src/server.js` — 라우트 등록, 맨 위 주석에 API 목록 추가
- Create `scripts/music-import.js` + `src/music/manifest.js` — 매니페스트 JSON → 곡 upsert
- Create `test/music-validate.test.js`, `test/music-routes.test.js`, `test/music-manifest.test.js`
- Modify `package.json` — `"test": "node --test test/"`, `"music:import"`
- Create `docs/music.md` — 곡 올리기 절차(S3 sync → 매니페스트 → import)

**MHz-FE**
- Create `src/music/logic.ts` — import 없는 순수 함수(곡 키·재생 기록·오류 처리 판단)
- Create `tests/music-logic.test.ts` — `node --test`로 실행. `tsconfig.json`의 `exclude`에 `tests` 추가
- Create `src/api/music.ts` — 뮤직 API 타입·호출
- Modify `src/player/types.ts`, `engine.ts`, `engine.trackplayer.ts`, `engine.expoaudio.ts` — 큐 재생
- Modify `src/store/player.ts` — `mode`, `music`
- Modify `src/store/prefs.ts` — `deviceId`
- Modify `src/player/controller.ts`, `service.ts`, `usePlaybackStatus.ts` — 모드 분기, 재생 기록
- Create `src/music/playLog.ts` — 재생 기록 전송
- Create `app/(tabs)/music.tsx`, `app/music/[id].tsx`, `app/music-player.tsx`
- Modify `app/(tabs)/_layout.tsx`, `src/components/BottomBar.tsx`, `app/_layout.tsx`
- Modify `CLAUDE.md` — 현재 상태에 뮤직 탭 추가

---

### Task 1: DB 스키마 (MHz-BE)

**Files:**
- Create: `db/migrations/007_music.sql`

**Interfaces:**
- Produces (테이블):
  - `music_themes(id text pk, group_key text not null check in ('situation','mood','genre','time'), title text not null, subtitle text, cover_url text, sort_order int not null default 0, is_active boolean not null default true)`
  - `music_tracks(id bigserial pk, title text not null, artist text, audio_url text not null unique check (audio_url like 'https://%'), duration_sec int not null check (duration_sec > 0), artwork_url text, source text not null check in ('mubert','suno','elevenlabs','lyria','other'), license_note text, is_active boolean not null default true, created_at timestamptz not null default now())`
  - `music_theme_tracks(theme_id text references music_themes on delete cascade, track_id bigint references music_tracks on delete cascade, sort_order int not null default 0, primary key (theme_id, track_id))`
  - `music_plays(id bigserial pk, track_id bigint not null references music_tracks on delete cascade, device_hash text not null, play_date date not null, listened_sec int not null, updated_at timestamptz not null default now(), unique (track_id, device_hash, play_date))` + 인덱스 `(play_date, track_id)`

- [ ] **Step 1: `007_music.sql` 작성**

위 테이블과 초기 테마를 넣는다. 초기 테마(id / group_key / title, sort_order는 이 순서대로 10, 20, …):
`commute/situation/출근길`, `focus/situation/공부·집중`, `workout/situation/운동`, `sleep/situation/잠들기 전`, `drive/situation/드라이브`, `cafe/situation/카페`, `calm/mood/잔잔한`, `upbeat/mood/신나는`, `emotional/mood/감성`, `rainy/mood/비 오는 날`, `lofi/genre/로파이`, `jazz/genre/재즈`, `piano/genre/피아노`, `acoustic/genre/어쿠스틱`, `edm/genre/EDM`, `morning/time/아침`, `night/time/밤`.

- [ ] **Step 2: 로컬 DB에 적용**

Run: `npm run migrate` (로컬 `.env`의 DATABASE_URL, 또는 지난번처럼 PGlite 소켓 서버)
Expected: `007_music.sql` 적용 로그. `psql -c "select count(*) from music_themes"` → `17`

- [ ] **Step 3: 커밋**

```bash
git add db/migrations/007_music.sql
git commit -m "feat: 뮤직 테마·곡·재생 기록 테이블 추가"
```

---

### Task 2: 요청 검사 함수 + 테스트 기반 (MHz-BE)

**Files:**
- Create: `src/music/validate.js`
- Create: `test/music-validate.test.js`
- Modify: `package.json` (scripts에 `"test": "node --test test/"`)

**Interfaces:**
- Produces:
  - `THEME_ID_RE = /^[a-z0-9-]{1,40}$/`
  - `parsePlayBody(body: unknown): { ok: true, value: { trackId: number, deviceId: string, listenedSec: number } } | { ok: false, error: string }`
  - `hashDevice(deviceId: string): string` — `sha256("mhz-music:" + deviceId)` hex

- [ ] **Step 1: 실패하는 테스트 작성**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlayBody, hashDevice } from '../src/music/validate.js';

const DEV = 'a1b2c3d4e5f6g7h8';
test('정상 값', () => {
  assert.deepEqual(parsePlayBody({ track_id: 3, device_id: DEV, listened_sec: 42.7 }),
    { ok: true, value: { trackId: 3, deviceId: DEV, listenedSec: 42 } });
});
test('listened_sec 는 0~3600 으로 자른다', () => {
  assert.equal(parsePlayBody({ track_id: 3, device_id: DEV, listened_sec: 99999 }).value.listenedSec, 3600);
});
test('잘못된 값은 거절', () => {
  for (const b of [null, {}, { track_id: 0, device_id: DEV, listened_sec: 1 },
    { track_id: 1.5, device_id: DEV, listened_sec: 1 }, { track_id: 1, device_id: 'short', listened_sec: 1 },
    { track_id: 1, device_id: 'x'.repeat(65), listened_sec: 1 }, { track_id: 1, device_id: 'bad id!!bad id!!', listened_sec: 1 },
    { track_id: 1, device_id: DEV, listened_sec: -1 }, { track_id: 1, device_id: DEV, listened_sec: 'a' }]) {
    assert.equal(parsePlayBody(b).ok, false, JSON.stringify(b));
  }
});
test('기기 해시는 원본을 담지 않고 항상 같다', () => {
  assert.equal(hashDevice(DEV), hashDevice(DEV));
  assert.ok(!hashDevice(DEV).includes(DEV));
  assert.equal(hashDevice(DEV).length, 64);
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL (모듈 없음)
- [ ] **Step 3: `validate.js` 구현** — device_id 규칙 `/^[A-Za-z0-9-]{16,64}$/`, track_id 양의 정수, listened_sec 유한한 숫자 ≥ 0 → `Math.min(3600, Math.floor(x))`. 해시는 `node:crypto`.
- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: 4개 PASS
- [ ] **Step 5: 커밋** — `git add src/music/validate.js test/music-validate.test.js package.json && git commit -m "feat: 뮤직 재생 기록 요청 검사"`

---

### Task 3: `/music/*` API (MHz-BE)

**Files:**
- Create: `src/music/routes.js`
- Modify: `src/server.js` (맨 위 주석 목록 + `await app.register(musicRoutes, { query })`)
- Create: `test/music-routes.test.js`

**Interfaces:**
- Consumes: Task 2 `THEME_ID_RE`, `parsePlayBody`, `hashDevice`. `src/db.js`의 `query(text, params)`.
- Produces (HTTP):
  - `GET /music/themes` → `200 [{ id, group_key, title, subtitle, cover_url, track_count }]`. 켜진 테마 중 켜진 곡이 1개 이상인 것만, `sort_order` 순. `cache-control: public, max-age=300`
  - `GET /music/themes/:id` → `200 { theme: {id, group_key, title, subtitle, cover_url}, tracks: [{ id, title, artist, audio_url, duration_sec, artwork_url }] }` (켜진 곡만, `music_theme_tracks.sort_order` → `track_id` 순). id 형식이 틀리면 400, 테마가 없거나 꺼졌으면 404. `max-age=300`
  - `POST /music/plays` `{ track_id, device_id, listened_sec }` → `204`. 검사 실패 400, 켜진 곡이 아니면 404.
  - 모듈 형태: `export default async function musicRoutes(app, { query })`

- [ ] **Step 1: 실패하는 테스트 작성**

`Fastify()`에 `musicRoutes`를 가짜 `query`(호출된 SQL·인자를 기록하고 정해 둔 rows를 돌려줌)와 함께 등록해 `app.inject`로 확인한다.

```js
test('GET /music/themes 는 rows 를 그대로 + 캐시 헤더', async () => { /* status 200, body deepEqual rows, cache-control 'public, max-age=300' */ });
test('GET /music/themes/:id 잘못된 id → 400', async () => { /* url '/music/themes/BAD!' → 400 */ });
test('GET /music/themes/:id 없는 테마 → 404', async () => { /* 가짜 query 가 테마 조회에 [] → 404 */ });
test('GET /music/themes/:id → {theme, tracks}', async () => { /* 테마 1행 + 곡 2행 → body.theme.id, body.tracks.length === 2 */ });
test('POST /music/plays 검사 실패 → 400, DB 호출 없음', async () => { /* listened_sec: -1 → 400, query 호출 0회 */ });
test('POST /music/plays 없는 곡 → 404', async () => { /* upsert 가 [] 반환 → 404 */ });
test('POST /music/plays → 204, 기기 원본 ID 를 DB 에 넘기지 않음', async () => {
  /* 204, 넘긴 params 에 device_id 원문이 없고 hashDevice(device_id) 가 있음 */
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL (routes 없음)
- [ ] **Step 3: `routes.js` 구현**

재생 기록 upsert는 곡이 켜져 있을 때만 넣고, 넣었으면 1행을 돌려받는다.

```sql
insert into music_plays (track_id, device_hash, play_date, listened_sec)
select t.id, $2, (now() at time zone 'Asia/Seoul')::date, $3
  from music_tracks t where t.id = $1 and t.is_active
on conflict (track_id, device_hash, play_date)
  do update set listened_sec = greatest(music_plays.listened_sec, excluded.listened_sec), updated_at = now()
returning id
```

- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: 전부 PASS
- [ ] **Step 5: 로컬 서버 확인** — `npm run dev` 후 `curl -s localhost:4100/music/themes` → `[]`(곡이 아직 없으므로). `curl -i -X POST localhost:4100/music/plays -H 'content-type: application/json' -d '{"track_id":1,"device_id":"a1b2c3d4e5f6g7h8","listened_sec":40}'` → `404`
- [ ] **Step 6: 커밋** — `git commit -m "feat: 뮤직 테마·곡 목록·재생 기록 API"`

---

### Task 4: 곡 가져오기 스크립트 + 운영 문서 (MHz-BE)

**Files:**
- Create: `src/music/manifest.js`, `scripts/music-import.js`, `test/music-manifest.test.js`, `docs/music.md`
- Modify: `package.json` (`"music:import": "node --env-file=.env scripts/music-import.js"`)

**Interfaces:**
- Produces:
  - 매니페스트 형식: `{ "base_url": "https://music.example.com", "tracks": [{ "file": "tracks/a.mp3", "title": "…", "artist": "…"|null, "duration_sec": 183, "artwork": "covers/a.jpg"|null, "source": "mubert", "license_note": "…", "themes": ["focus", "lofi"] }] }`
  - `parseManifest(json: unknown, knownThemeIds: Set<string>): { ok: true, tracks: Array<{ audioUrl, title, artist, durationSec, artworkUrl, source, licenseNote, themes: string[] }> } | { ok: false, errors: string[] }` — `errors`는 `"tracks[3].duration_sec: 양의 정수여야 해요"`처럼 위치를 담는다
  - 실행: `npm run music:import -- <manifest.json> [--dry-run]`

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('base_url 과 file 을 이어 https 주소를 만든다', ...);          // 'https://m.example.com/' + 'tracks/a.mp3' → 'https://m.example.com/tracks/a.mp3' (슬래시 중복 없음)
test('http base_url 은 거절', ...);                                  // errors 에 'base_url' 포함
test('모르는 테마 id 는 거절', ...);                                 // themes: ['nope'] → errors[0] 에 'tracks[0].themes' 포함
test('필수값·source 값 검사', ...);                                  // title 빈 문자열, duration_sec 0, source 'abc' → 각각 오류
test('같은 file 이 두 번 나오면 거절', ...);
test('오류가 여러 개면 전부 모은다', ...);                           // errors.length === 3
```

- [ ] **Step 2: 실패 확인** — `npm test` / FAIL
- [ ] **Step 3: `manifest.js` 구현** — 위 시그니처대로. 테마가 0개인 곡도 거절한다(어느 화면에도 안 나오므로).
- [ ] **Step 4: 통과 확인** — `npm test` / PASS
- [ ] **Step 5: `music-import.js` 구현** — `music_themes`에서 id 목록을 읽어 `parseManifest`. 오류가 있으면 모두 출력하고 종료 코드 1. `--dry-run`이면 결과 요약만 출력. 아니면 한 트랜잭션에서 곡을 `audio_url` 기준으로 upsert(`on conflict (audio_url) do update`)하고, 그 곡의 `music_theme_tracks`를 매니페스트 내용으로 바꾼다(지우고 다시 넣음, `sort_order`는 매니페스트 순서 × 10). 마지막에 `추가 N곡, 갱신 M곡` 출력. 트랜잭션은 `pool.connect()`로 연다.
- [ ] **Step 6: `docs/music.md` 작성** — (1) `aws s3 sync ./music s3://<버킷>/ --content-type audio/mpeg --exclude "*" --include "*.mp3"` 등 업로드, (2) 매니페스트 예시, (3) `--dry-run` → 실제 실행, (4) 곡 끄기(`update music_tracks set is_active=false where id=…`), (5) 사전 준비의 라이선스 확인 항목.
- [ ] **Step 7: 실제 확인** — 시험용 곡 매니페스트로 `npm run music:import -- music.json --dry-run` → 요약, 실행 → `추가 N곡`. `curl localhost:4100/music/themes` 에 곡을 넣은 테마가 `track_count`와 함께 나온다.
- [ ] **Step 8: 커밋** — `git commit -m "feat: 뮤직 곡 매니페스트 가져오기 스크립트와 운영 문서"`

---

### Task 5: 순수 판단 함수 + 뮤직 API 클라이언트 (MHz-FE)

**Files:**
- Create: `src/music/logic.ts`, `tests/music-logic.test.ts`, `src/api/music.ts`
- Modify: `tsconfig.json` (`"exclude"`에 `"tests"` 추가), `package.json` (`"test": "node --test tests/"`)

**Interfaces:**
- Produces (`src/music/logic.ts`, import 없음):
  - `MUSIC_KEY_PREFIX = 'music:'`
  - `musicTrackKey(id: number): string` → `'music:12'`
  - `parseMusicTrackKey(key: string | undefined | null): number | null`
  - `playReport(lastKey: string | undefined, lastPositionSec: number): { track_id: number; listened_sec: number } | null` — 음악 곡이 아니거나 1초 미만이면 null, 초는 내림
  - `errorAction(consecutiveErrors: number, queueLength: number): 'retry' | 'skip' | 'stop'` — 1번째 오류는 `retry`, 그다음부터 `skip`, `consecutiveErrors > queueLength`이면 `stop`
- Produces (`src/api/music.ts`, `apiGet` 재사용):
  - `type MusicGroup = 'situation' | 'mood' | 'genre' | 'time'`
  - `type MusicTheme = { id: string; group_key: MusicGroup; title: string; subtitle: string | null; cover_url: string | null; track_count: number }`
  - `type MusicTrack = { id: number; title: string; artist: string | null; audio_url: string; duration_sec: number; artwork_url: string | null }`
  - `getMusicThemes(): Promise<MusicTheme[]>`, `getMusicTheme(id: string): Promise<{ theme: Omit<MusicTheme, 'track_count'>; tracks: MusicTrack[] }>`
  - `postMusicPlay(body: { track_id: number; device_id: string; listened_sec: number }): Promise<void>` — 실패해도 throw 하지 않는다(재생 기록은 버려도 됨)
  - `MUSIC_GROUP_LABEL: Record<MusicGroup, string>` = `{ situation: '상황', mood: '무드', genre: '장르', time: '시간대' }`

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/music-logic.test.ts`, import 경로는 `'../src/music/logic.ts'`)

```ts
test('곡 키 왕복', () => { assert.equal(parseMusicTrackKey(musicTrackKey(12)), 12); });
test('라디오 채널 id 는 곡이 아님', () => { assert.equal(parseMusicTrackKey('kbs-1radio'), null); assert.equal(parseMusicTrackKey(undefined), null); assert.equal(parseMusicTrackKey('music:abc'), null); });
test('재생 기록', () => {
  assert.deepEqual(playReport('music:3', 41.9), { track_id: 3, listened_sec: 41 });
  assert.equal(playReport('music:3', 0.5), null);
  assert.equal(playReport('kbs-1radio', 100), null);
});
test('오류 처리: 한 번 재시도 → 건너뛰기 → 모두 실패하면 멈춤', () => {
  assert.equal(errorAction(1, 5), 'retry');
  assert.equal(errorAction(2, 5), 'skip');
  assert.equal(errorAction(5, 5), 'skip');
  assert.equal(errorAction(6, 5), 'stop');
  assert.equal(errorAction(2, 1), 'stop');
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL (모듈 없음)
- [ ] **Step 3: `logic.ts` 구현**
- [ ] **Step 4: 통과 확인** — `npm test` / PASS
- [ ] **Step 5: `src/api/music.ts` 구현** — `postMusicPlay`는 `apiGet`처럼 8초 타임아웃, `method: 'POST'`, JSON 본문.
- [ ] **Step 6: 타입 확인** — Run: `npx tsc --noEmit` / Expected: 오류 없음
- [ ] **Step 7: 커밋** — `git commit -m "feat: 뮤직 판단 함수와 API 클라이언트"`

---

### Task 6: 엔진 큐 재생 (MHz-FE)

**Files:**
- Modify: `src/player/types.ts`, `src/player/engine.ts`, `src/player/engine.trackplayer.ts`, `src/player/engine.expoaudio.ts`

**Interfaces:**
- Consumes: Task 5 `musicTrackKey`
- Produces (`types.ts`):
  - `type QueueTrack = { key: string; url: string; title: string; artist: string; artworkUrl: string | null; durationSec: number }`
  - `Engine`에 추가: `playQueue(tracks: QueueTrack[], startIndex: number, isLatest: () => boolean): Promise<void>`, `skip(delta: 1 | -1): Promise<void>`, `resumeQueue(): Promise<void>`, `seekTo(sec: number): Promise<void>`, `activeTrackPosition(): Promise<{ key: string; position: number } | null>`, `useProgress(): { position: number; duration: number }`
- Produces (`engine.ts`): `playQueue`, `skipTrack`, `resumeQueue`, `seekTrack`, `activeTrackPosition`, `useTrackProgress` 내보내기

- [ ] **Step 1: `engine.trackplayer.ts` 구현**
  - `playQueue`: `setup` → `reset` → `add(tracks.map(...))`(`id: key`, `type: TrackType.Default`, `duration: durationSec`, 이미지 없으면 앱 아이콘, `isLiveStream` 없음) → `isLatest()` 확인 → `skip(startIndex)` → `setRepeatMode(RepeatMode.Queue)` → `play()`
  - `play`(라디오)는 큐를 비우기 전에 `setRepeatMode(RepeatMode.Off)`.
  - `skip`: `skipToNext`/`skipToPrevious`. 첫 곡에서 이전이면 `seekTo(0)`.
  - `capabilities`에 `Capability.SeekTo` 추가.
  - `useProgress`: track-player의 `useProgress(1000)`.
  - `activeTrackPosition`: `getActiveTrack()`의 `id`와 `getProgress().position`.
- [ ] **Step 2: `engine.expoaudio.ts` 구현** (Expo Go 확인용) — 큐를 배열로 들고 있다가 `didJustFinish`에서 다음 곡으로 `replace`, 마지막 곡 다음은 처음 곡. `useProgress`는 0.5초 상태 업데이트의 `currentTime`·`duration`(값이 1초 이상 바뀔 때만 갱신).
- [ ] **Step 3: 타입 확인** — `npx tsc --noEmit` / 오류 없음
- [ ] **Step 4: 커밋** — `git commit -m "feat: 오디오 엔진 큐 재생 추가"`

---

### Task 7: controller 모드 분기·재생 기록 (MHz-FE)

**Files:**
- Modify: `src/store/player.ts`, `src/store/prefs.ts`, `src/player/controller.ts`, `src/player/service.ts`, `src/player/usePlaybackStatus.ts`
- Create: `src/music/playLog.ts`

**Interfaces:**
- Consumes: Task 5 `playReport`, `errorAction`, `musicTrackKey`, `postMusicPlay`, `MusicTrack`. Task 6 엔진 함수.
- Produces:
  - `usePlayerStore`에 `mode: 'radio' | 'music'`(기본 `'radio'`), `music: { themeId: string; themeTitle: string } | null`
  - `usePrefs`에 `deviceId: string`(처음 실행 때 한 번 만들고 저장. 32자 `[a-z0-9]`, `Math.random` 기반으로 충분 — 중복 집계 방지용일 뿐)
  - `controller.playTheme(theme: { id: string; title: string }, tracks: MusicTrack[], startIndex: number, opts?: { fromUser?: boolean }): Promise<void>`
  - `controller.onActiveTrackChanged(e: { lastTrack?: { id?: string }; lastPosition: number }): void` — service.ts에서 호출
  - `playLog.reportPlay(lastKey: string | undefined, lastPositionSec: number): void`
  - `usePlaybackStatus()` — 라디오 화면용. `mode === 'music'`이면 `{ isPlaying: false }`
  - `useMusicPlaybackStatus()` — 음악 화면용. `mode === 'music'`일 때만 엔진 상태

- [ ] **Step 1: store·prefs 필드 추가** (prefs는 persist 대상에 `deviceId` 포함)
- [ ] **Step 2: `playLog.ts` 구현** — `playReport` 결과가 있으면 `postMusicPlay({ ...report, device_id })`, 기다리지 않는다.
- [ ] **Step 3: controller 수정**
  - `playTheme`: `stopAudioAd()` → `blockedByCellular(fromUser)`면 끝 → 지금 음악 곡 위치를 `activeTrackPosition()`으로 읽어 `reportPlay` → `seq = ++requestSeq`, `setState({ mode: 'music', music, loading: true, error: null })` → `playQueue(tracks → QueueTrack, startIndex, () => seq === requestSeq)` → `loading: false`. 실패 시 라디오와 같은 오류 처리. `currentId`는 건드리지 않는다(LIVE 상단 카드가 마지막 라디오 채널을 계속 보여 주도록). 음악 재생 전 광고는 넣지 않는다.
  - `start()`(라디오): 맨 앞에서 음악 모드였으면 `activeTrackPosition()` → `reportPlay`, 그리고 `mode: 'radio', music: null`.
  - `resume`: 음악 모드면 `blockedByCellular` 확인 후 `resumeQueue()`.
  - `playNext`/`playPrev`: 음악 모드면 `skipTrack(±1)`.
  - `retryCurrent`: 음악 모드면 연속 오류 수를 올리고 `errorAction(count, 큐 길이)` → `retry`는 `resumeQueue()`, `skip`은 `skipTrack(1)`, `stop`은 `stopStream()` + `error: '음악을 재생할 수 없어요. 잠시 후 다시 시도해 주세요.'`. 연속 오류 수는 곡이 바뀌어 재생이 시작되면(`onActiveTrackChanged`에서 `track`이 있으면) 0으로 되돌린다.
  - `stop`: 음악 모드면 재생 기록을 먼저 보낸다.
  - `onActiveTrackChanged`: `reportPlay(e.lastTrack?.id, e.lastPosition)`.
- [ ] **Step 4: `service.ts`** — `Event.PlaybackActiveTrackChanged` → `onActiveTrackChanged`.
- [ ] **Step 5: 타입 확인** — `npx tsc --noEmit` / 오류 없음
- [ ] **Step 6: 에뮬레이터 확인** (Task 8 화면이 아직 없으면 Task 8 뒤에 함께 한다) — `npx expo run:android`, 시험용 곡이 들어간 서버를 가리키게 한 뒤:
  1. 테마 재생 → LIVE 탭: 라디오 카드에 ON AIR·이퀄라이저 없음, 상단 카드는 마지막 채널 일시정지 모양 (Review Focus 1)
  2. 알림 플레이어 다음/이전 → 곡이 바뀜, 일시정지 → 재생 → 같은 자리에서 이어짐 (Review Focus 2)
  3. 음악 재생 중 LIVE에서 채널 누름 → 라디오만 나옴, 서버 `select * from music_plays order by updated_at desc limit 1`에 방금 곡이 있음 (Review Focus 3)
  4. 마이 > 셀룰러 데이터 끔 + 에뮬레이터 셀룰러 전환 → 테마 재생 시 안내, 재생 안 됨 (Review Focus 4)
  5. 매니페스트에 없는 파일 주소로 곡 하나를 넣고(`audio_url` 끝을 일부러 틀리게) 테마 재생 → 그 곡에서 다음 곡으로 넘어감. 모든 곡을 틀린 주소로 둔 테마 → 오류 문구와 함께 멈춤 (Review Focus 5)
- [ ] **Step 7: 커밋** — `git commit -m "feat: 라디오·음악 재생 모드 분리와 음악 재생 기록"`

---

### Task 8: 뮤직 탭·테마·플레이어 화면 (MHz-FE)

**Files:**
- Create: `app/(tabs)/music.tsx`, `app/music/[id].tsx`, `app/music-player.tsx`
- Modify: `app/(tabs)/_layout.tsx` (`<Tabs.Screen name="music" options={{ title: '뮤직' }} />`를 schedule과 my 사이에), `src/components/BottomBar.tsx` (`TABS`에 `{ href: '/music', path: '/music', label: '뮤직', icon: 'musical-notes-outline' }`를 편성 다음에), `app/_layout.tsx` (`music-player`를 `player`와 같은 옵션으로 등록)

**Interfaces:**
- Consumes: Task 5 `getMusicThemes`, `getMusicTheme`, `MUSIC_GROUP_LABEL`. Task 7 `playTheme`, `togglePlay`, `playNext`, `playPrev`, `useMusicPlaybackStatus`, `usePlayerStore`. Task 6 `useTrackProgress`, `seekTrack`.

- [ ] **Step 1: `music.tsx` (뮤직 탭)** — 헤더 '뮤직'. 칩 `전체 | 상황 | 무드 | 장르 | 시간대`(LIVE 분류 칩과 같은 모양). 2열 테마 카드(커버 이미지 3:2 — 없으면 테마 id로 정한 그라데이션 + 제목, `ChannelArt`와 비슷하게. 아래에 제목·`N곡`). 지금 재생 중인 테마 카드는 LIVE와 같은 파란 테두리 + 이퀄라이저. 카드를 누르면 `/music/[id]`. 불러오는 중에는 스켈레톤, 실패하면 '음악 목록을 불러오지 못했어요' + 다시 시도 버튼, 테마가 0개면 '준비 중이에요'. 맨 아래 여백 `useBottomBarSpace()`. 탭 화면에서 `usePathname` 금지.
- [ ] **Step 2: `music/[id].tsx` (테마 화면)** — `BackHeader`, 큰 커버, 제목·부제·`N곡 · 총 M분`, '전체 재생' 버튼(`playTheme(theme, tracks, 0, { fromUser: true })` 후 `/music-player`로 이동), 곡 목록(번호·제목·아티스트·길이 `m:ss`, 누르면 그 곡부터 재생). 지금 재생 중인 곡은 파란 글씨. 곡이 0개면 '아직 곡이 없어요', 전체 재생 버튼 비활성.
- [ ] **Step 3: `music-player.tsx`** — 아래에서 올라오는 화면. 곡 이미지(없으면 테마 그라데이션), 제목·아티스트, 테마명, 진행 바(드래그하면 `seekTrack`) + `m:ss / m:ss`, 이전·재생/일시정지·다음. 음악 모드가 아니면(라디오로 바뀜) 뒤로 간다.
- [ ] **Step 4: 타입·린트 확인** — `npx tsc --noEmit && npm run lint` / 오류 없음
- [ ] **Step 5: 에뮬레이터 확인** — 탭 4개가 보이고, 탭 이동이 지금처럼 빠르다(뮤직 탭이 다른 탭을 다시 그리지 않음). 테마 → 전체 재생 → 플레이어 → 진행 바 이동 → 잠금화면에 곡 제목·이미지. 이어서 Task 7 Step 6의 다섯 가지 확인.
- [ ] **Step 6: 커밋** — `git commit -m "feat: 뮤직 탭·테마·음악 플레이어 화면"`

---

### Task 9: 배포·문서 정리

**Files:**
- Modify: `MHz-FE/CLAUDE.md`, `MHz-BE/CLAUDE.md` (현재 상태에 날짜와 함께 뮤직 탭·API·곡 저장 위치·재생 기록 규칙 추가)

- [ ] **Step 1: 서버 배포** — DB 서버에 `npm run migrate`(007), DailyNews 서버에서 api 컨테이너 재시작. `curl https://mhz.api.adpilot.co.kr/music/themes` → 200.
- [ ] **Step 2: 실제 곡 가져오기** — 라이선스 확인이 끝난 곡만 `npm run music:import`.
- [ ] **Step 3: 실기기 확인** — 갤럭시 A17에서 Task 7 Step 6 다섯 가지 + 백그라운드 30분 연속 재생(테마 반복). iOS는 가능할 때.
- [ ] **Step 4: CLAUDE.md 두 곳 갱신 후 커밋** — `git commit -m "docs: 뮤직 탭 현재 상태 기록"`

---

## 다음 계획(2단계, 별도 문서)

- AI 차트: `music_plays`에서 30초 이상 재생만 세어 일간(어제 KST)·주간(최근 7일) Top100. 매일 04:10 crawler 스케줄러가 `music_chart_snapshots`에 저장, `GET /music/chart?period=daily|weekly`. 뮤직 탭 맨 위에 차트 섹션.
- 음악 재생 전 오디오 광고, 어드민 곡·테마 관리 화면.
