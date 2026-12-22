# 메가헤르츠(MHz) — Backend (Node.js API 서버)

메가헤르츠 라디오 앱([MHz-FE](https://github.com/khamaeleon/MHz-FE))에 편성표·선곡표·검색 데이터를 내려주는 API 서버.

- 기획서: https://claude.ai/artifact/X23WWAswXHuJ1cTNDRHcHt (10장 백엔드 구조, 11장 DB 구조)
- 사용자는 한국어로 소통한다. 답변·커밋 메시지·주석은 한국어.

## 인프라 (2026-11-26 결정)

- DB: AWS EC2 `EC2-AdPilot-DB`의 PostgreSQL 17 (`mhz` DB / `mhz_app` 계정). 같은 서버에 DailyNews(`daily_news`)도 있고, AdPilot은 MariaDB를 쓴다. 다른 DB에는 손대지 않는다.
- PostgreSQL은 `localhost`와 VPC 사설 IP로만 열려 있다. 인터넷에 열지 않는다.
- API 서버: DailyNews 앱이 돌고 있는 EC2에 docker-compose로 띄운다(같은 VPC). 컨테이너 2개: `api`(:4100, 기본 127.0.0.1 — ALB 용으로 `.env` 의 `MHZ_BIND=0.0.0.0`), `crawler`(src/crawl/scheduler.js — 선곡 5분·MBC 선곡 1분, 편성 매일 04:00 KST).
- 외부 주소: `https://mhz.api.adpilot.co.kr` (Route 53 → AdPilot 과 공용 ALB, ACM 인증서 `*.api.adpilot.co.kr`). ALB → DailyNews 서버 nginx(80, `/etc/nginx/conf.d` 의 mhz 서버 블록) → `127.0.0.1:4100`. AdPilot 기존 규칙은 건드리지 않는다.
- Supabase는 쓰지 않기로 했다.

## 원칙

- 오디오 스트림은 서버를 거치지 않는다. 앱이 방송사에서 직접 받는다.
- 서버 DB에는 공용 방송 데이터만. 즐겨찾기·설정은 앱 기기에 저장, 로그인 없음.
- 비밀번호·접속 정보는 `.env`에만. 커밋하지 않는다.
- 스키마 변경은 `db/migrations/`에 새 번호 파일을 추가하고 `npm run migrate`로 적용한다(기존 파일 수정 금지).

## 현재 상태

- API·마이그레이션·수집기 뼈대 완료. SQL은 로컬 PostgreSQL 16으로 검증했다.
- 2026-11-26 배포 완료: DB 서버에 mhz DB·mhz_app 계정·pg_hba 설정, DailyNews 서버(172.31.7.62)에서 docker-compose 로 api·crawler 실행 중.
- 2026-11-26: 외부 주소 연결 완료(`https://mhz.api.adpilot.co.kr/health` 정상). 앱이 편성·선곡·LIVE 현재 방송을 이 주소로 호출한다.
- 채널 30개(3사 + EBS·CBS·TBS·TBN·종교·공영 등). `002_more_channels.sql` 로 방송사 제약을 넓히고 `frequency` null 허용·`frequency_band`(FM/AM) 추가. seed 는 앱 `channels.ts` 와 같은 값으로 덮어쓴다. SQL은 PGlite(Postgres WASM)로 검증했다.
- 수집 원본은 kbs·mbc·sbs 만 있다. 나머지 방송사는 `getSource()` 가 빈 결과를 돌려준다.
- 편성표·선곡표 수집기 구현(2026-11-26): KBS 6채널·MBC 3채널·SBS 러브/파워. 원본과 주의점은 `docs/data-sources.md`.
  - 편성: 7일치, 선곡: 최근 1시간 안의 프로그램만 조회. MBC 선곡은 "지금 나오는 곡" API라 스케줄러가 `songs mbc` 를 1분마다 따로 돌린다.
  - PGlite(Postgres WASM) 소켓 서버로 migrate → schedule → songs → API(/channels/:id/now, /schedule) 까지 확인. 실서버 배포는 아직.
  - 프로그램 이미지는 iOS ATS 때문에 https 로 바꿔 저장한다. songs.program_id 는 아직 채우지 않는다.
  - 고릴라디오M·그 외 방송사는 수집 원본이 없어 빈 결과.
- `003_initial_faqs_notice.sql`(2026-12-01): 앱 마이 탭 FAQ 8개 + 첫 공지 1개. faqs·notices 는 중복 방지 키가 없어 seed 가 아니라 마이그레이션으로 넣었다. 서버에 `docker compose run --rm api node scripts/migrate.js` 로 적용해야 앱에 보인다. PGlite 로 검증.
- `004_audio_ads_config.sql`(2026-12-01): app_config 에 `audio_ads` 키(앱 오디오 광고 설정: launch/preroll 의 enabled·media_script_no, preroll.min_interval_sec=10). 앱이 GET /config 로 읽는다. 어드민 페이지가 이 값을 고친다. 이미 있으면 덮어쓰지 않음(on conflict do nothing). PGlite 로 검증. 서버 적용은 `docker compose run --rm api node scripts/migrate.js`.
- `005_admob_units_config.sql`(2026-12-01): app_config 에 `admob_units` 키(LIVE 네이티브·편성 배너 광고 단위 ID, ios/android 별). 앱이 GET /config 로 읽는다.
- `006_preroll_per_channel.sql`(2026-12-01): 프리롤 광고를 채널별 지면으로. `audio_ads.preroll.channels` = {채널 id: mediaScriptNo}, 처음엔 30채널 모두 `93c12425-79c6-4a31-9ac6-cd23c63839a0`(새 DB 는 seed 가 마이그레이션 뒤라 seed 채널 id 목록도 함께 넣음). 맵에 없는 채널은 `preroll.media_script_no`(기본 지면). 이미 channels 맵이 있으면 건드리지 않음. 어드민 '채널별 지면 ID' 목록에서 고치고, 빈 칸은 저장하지 않아 기본 지면을 쓴다. 없는 채널 id 는 400.
- 어드민 페이지(2026-12-01): `https://mhz.api.adpilot.co.kr/admin`. `src/admin/routes.js`(Fastify 플러그인, 훅은 /admin 라우트에만 적용) + `src/admin/page.html`(의존성 없는 단일 HTML) + `src/admin/settings.js`(기본값·검사 — 앱 `src/ads/adSettings.ts` 기본값과 같게 유지).
  - 탭 2개: '광고 설정'(오디오 광고·AdMob) / '채널'(채널 활성화 스위치, 바꾸면 바로 저장 — `PUT /admin/api/channels/:id {is_active}`). 끈 채널은 GET /channels·검색·수집기에서 빠지고(기존 `is_active` 조건), 앱은 GET /channels 에 없는 채널을 목록에서 숨긴다. seed 는 is_active 를 덮어쓰지 않는다.
  - 고칠 수 있는 것: 오디오 광고(시작·채널 재생 전 광고의 사용 여부·지면 ID, 프리롤 채널별 지면 ID·'모든 채널에 적용', 프리롤 횟수 제한 초), AdMob 광고 단위(LIVE 네이티브·편성 배너, iOS/Android). 지면 ID 옆 '응답 확인'은 서버가 oaple 광고를 받아 제목·길이만 보여 준다(노출 보고 안 함). AdMob 앱 ID 는 앱 빌드(app.json)라 못 바꾼다.
  - 로그인: `.env` 의 `ADMIN_PASSWORD`(8자 이상, 없으면 /admin 404). 서명 쿠키 세션 12시간(HttpOnly·SameSite=Strict·Path=/admin, https 면 Secure), 비밀번호를 바꾸면 세션 전부 무효. 로그인 실패 IP당 15분 10회 제한, 쓰기 요청은 Origin 검사. 새 의존성 없음.
  - 저장은 app_config upsert. 앱은 실행 시 /config 를 1회 읽고, /config 응답 캐시가 5분이라 최대 5분 + 앱 재실행 뒤 반영.
  - 로컬 검증(PGlite 소켓 서버 + 실제 server.js): 로그인 실패/성공, 미로그인 401, 잘못된 값 400, 저장 → /config 반영, 다른 Origin 403, 광고 응답 확인, 공개 API 헤더 영향 없음.
- 테스트 APK 배포(2026-12-01): 공개 페이지 `https://mhz.api.adpilot.co.kr/download`(로그인 없음, 내려받기 버튼 + PC 용 QR, noindex) · `/download/mhz.apk` · `/download/info`. 파일은 어드민 'APK 배포' 탭에서 올린다(768KB 조각 업로드 — 앞단 nginx 기본 1MB 요청 제한을 피하려고, 첫 조각 zip 시그니처 확인, 최대 300MB, 다 받으면 교체). 저장 위치는 `APK_DIR`(기본 `/app/downloads`) = docker-compose 의 이름 있는 볼륨 `apk`(Dockerfile 이 폴더를 node 소유로 만들어 둠). 코드: `src/download/`(store.js·routes.js·page.html). QR 은 cdnjs 의 qrcodejs 1.0.0(어드민·다운로드 페이지 CSP 에 cdnjs 허용). 로컬 검증: 42.7MB APK 조각 업로드 → 내려받은 파일 sha256 일치, 인증 없음 401, zip 아님 400, 큰 조각 413.
- 정사각형 아트워크(2026-12-03): `GET /artwork?src=<프로그램 이미지 https 주소>` (`src/artwork.js`, 새 의존성 `sharp`). 16:9 프로그램 이미지를 600×600 캔버스 가운데에 통째로(폭 75%) 넣고 위아래는 같은 이미지를 흐리고 어둡게 깔아 JPEG 로. 갤럭시 알림 플레이어·iOS 잠금화면이 아트워크를 정사각형으로 잘라 키워 글자 일부만 보이던 문제 때문(갤럭시 A17 에서 정사각형 이미지로 확인). 열린 프록시가 되지 않게 `programs.thumbnail_url` 에 있는 주소만 받는다(없으면 404, https 아니면 400). 메모리 캐시 200개·6시간, 응답 캐시 하루. 앱 `src/player/useNowPlayingSync.ts` 가 이 주소를 쓴다 — 서버에 배포하기 전엔 앱 알림 플레이어 이미지가 안 뜬다. lockfile 에 Alpine(linuxmusl) sharp 바이너리 포함. 로컬 검증(PGlite + server.js): 200 image/jpeg 600×600, 모르는 주소 404, http 400.
- 채널 URL 문서 `docs/channels-sample.md`(2026-12-03): 30채널마다 미디어 URL(고정 주소 또는 방송사 조회 API)·편성표·선곡표 방송사 원본 URL 샘플(날짜 20261203, KBS·SBS 선곡은 그날 프로그램 코드 예시, MBC 선곡은 '지금 나오는 곡' 전 채널 API). 원본이 없는 채널은 '없음'. 앱 `channels.ts`·수집기(`src/crawl/sources`) 기준 스냅샷이라 채널이 바뀌면 다시 만든다. 어드민 '채널 URL' 탭이 `GET /admin/api/channel-urls` 로 이 파일을 읽어 그린다(로그인 필요, '문서 다운로드' 버튼은 받은 내용을 mhz-channel-urls.txt 로 저장) → Dockerfile `COPY docs ./docs`, .dockerignore `!docs/*.md`. 로컬(PGlite + server.js)에서 401·로그인 후 표시 확인. 국방FM 미디어 주소는 curl 로 400(앱에서 되는지는 별도 확인).
- 인라이브 라이브 방송 목록(2026-12-10, **제휴 전 개발용** — 앱 출시 전에 인라이브와 제휴하고 공식 API 를 받으면 `fetchLiveRooms` 만 바꾼다): `GET /music/inlive/live` → `{rooms:[{id, station, title, dj, listeners, tags, image, pls}]}` (앱 뮤직 탭 '라이브'). `src/music/inlive.js` 가 사이트의 '라이브 방송 전체'(/toplive) 방식 그대로 손님 세션 쿠키 + csrf-token 을 받아 `POST /ajaxGetTopLiveList`(page_no, 쪽당 24개, 보통 10쪽 안팎)를 한 쪽씩 차례로 부른다. f_allow 1·2(누구나)만 — 3 회원 전용·4 비공개는 뺀다. 2026-12-10 기준 공개 방 약 190개, 받는 데 약 2초 → 메모리 캐시 1분(동시 요청은 한 번만, 실패하면 지난 목록, 처음부터 실패면 502). DB 는 쓰지 않는다. 오디오는 앱이 `http://<방송국 id>.inlive.co.kr/live/listen.pls`(공개)에서 재생할 때 받는다. 테스트 `npm test`(node --test test/, `test/inlive.test.js`). 로컬 확인: `DATABASE_URL=postgres://none@127.0.0.1:1/none PORT=4199 node src/server.js` 로 띄우면 DB 없이도 이 API 는 된다. 실서버 배포는 아직.
- 유튜브 음악(2026-12-10): 어드민 '유튜브' 탭에서 YouTube Data API 로 검색(재생목록/영상, 영상은 퍼가기 가능한 것만, 재생목록은 곡 수) → '추가'(서버가 oEmbed 로 퍼가기 가능 여부 확인, 제목·채널은 검색 결과 값 우선) → 앱 노출 켜기/끄기·↑↓ 순서·삭제. 테이블 `music_youtube`(`007_music_youtube.sql`). 공개 API `GET /music/youtube`(켜진 것, 1분 캐시), `GET /music/youtube/embed/:kind/:id`(앱 WebView 용 공식 퍼가기 플레이어 페이지 — 등록·켜진 것만, CSP frame-src youtube). WebView 는 Referer 가 비어 퍼가기 플레이어가 막힐 수 있어 우리 도메인 페이지에 iframe 으로 넣는다. 검색 키는 `.env` 의 `YOUTUBE_API_KEY`(없으면 검색만 503 안내) — Google Cloud 에서 사용자가 직접 만든다. 검색 1번 100 유닛·기본 하루 10,000 유닛. 어드민 이미지 CSP 에 `https://i.ytimg.com` 추가. 코드: `src/music/youtube.js`(검색·oEmbed·재생 페이지), `src/admin/youtube.js`(어드민 API, adminRoutes 안에서 등록 → 로그인·Origin 훅 적용), 테스트 `test/youtube.test.js`. 로컬은 PGlite 소켓 서버(5499)로 migrate·어드민 화면 확인. 실서버 배포·migrate 는 아직.
- 어드민 '채널' 탭(2026-12-10): 유튜브 탭과 같은 카드 그리드. 카드 이미지는 지금 방송 중인 프로그램(`GET /admin/api/channels` 가 `now {title, thumbnail_url}`·`short_name`·`colors` 도 준다), 없으면 채널 아트(그라데이션 + 짧은 이름 + 주파수). 분류 칩은 앱 LIVE 칩과 같은 묶음 + '꺼진 채널'. 끈 카드는 흐리게. 프로그램 이미지 도메인이 방송사마다 달라 어드민 CSP `img-src` 를 `https:` 로 넓혔다.
- 어드민 '뮤직 채널' 탭(2026-12-10): 라디오 채널 탭과 같은 카드 그리드로 인라이브 인스테이션 17채널·지금 방송 중인 라이브 방송국을 켜고 끈다(칩: 전체·인스테이션·라이브·꺼진 채널). 끄면 `music_hidden`(`008_music_hidden.sql`, kind instation|live + ref_id, 라이브는 숨길 때의 방송국 이름·이미지도)에 저장, 켜면 삭제. 라이브는 방송국 단위라 방송이 끝났다 다시 시작해도 숨김 유지(방송 안 하는 숨긴 방송국도 '꺼진 채널'에 보인다). `GET /music/inlive/live` 는 숨긴 방송국을 빼고 주고, `GET /music/settings` → `{hidden_instation:[...]}`(1분 캐시)로 앱이 인스테이션을 뺀다. 인스테이션 목록은 서버 `src/music/instation.js` 에도 있다 — 앱 `src/data/musicChannels.ts` DEFS 와 같게 유지. 코드 `src/admin/music.js`·`src/music/channels.js`, 테스트 `test/music-channels.test.js`. adminRoutes 는 `{ getLiveRooms }` 옵션으로 라이브 캐시를 받는다.
- 어드민 탭 구성(2026-12-10): `광고 설정 | 채널 관리 | APK 배포 | 가이드`. '가이드' 하위 메뉴 `라디오 채널 가이드(패널 urls, 기존 채널 URL 문서) | 뮤직 채널 가이드(guide-music, 인라이브 연동 방식·약관/저작권 문제·제휴 방향·출시 전 체크) | 유튜브 채널 가이드(guide-youtube, 공식 플레이어 정책·문제점·AMU/Loudly/제작자 계약 등 백그라운드 가능한 AI 음원 방향)` — 내용은 page.html 에 고정 HTML(2026-12-10 기준, 상황이 바뀌면 같이 고친다). 하위 메뉴는 `SUB_GROUPS`(manage·guide) + `nav[data-group]`. '채널 관리' 안에 하위 탭(알약 모양 `#manageNav`) `라디오 채널 | 뮤직 채널 | 유튜브 채널` — 패널 이름은 그대로 channels·music·youtube, `selectTab` 이 하위 이름을 받으면 채널 관리로 연다. 마지막으로 본 화면(localStorage `mhz-admin-tab`)으로 다시 연다.
- 어드민 로고(2026-12-10, 12-14 막대 M 만 M6 로 바꾼 M6Hz 로고): 헤더에 앱과 같은 로고(`src/admin/logo.png` = MHz-FE `assets/logo.png`), 탭 아이콘 `src/admin/favicon.png`(앱 icon.png 64px) — MHz-FE `scripts/make-m6-logo.py` 가 함께 만든다. `GET /admin/logo.png`·`/admin/favicon.png`(로그인 없이). 앱 로고를 바꾸면 이 두 파일도 다시 복사한다.
- AdMob 영역별 켜기/끄기(2026-12-11): `admob_units.live_native.enabled`·`schedule_banner.enabled`(기본 true, 예전에 저장된 값은 켜짐으로 본다). 어드민 'AdMob 광고 단위' 카드의 '사용' 체크. 끄면 앱이 그 영역의 광고 칸(자리)을 빼고 광고를 요청하지 않는다. 테스트 `test/settings.test.js`. 마이그레이션 없음.
- 유튜브 검색 방식(2026-12-11): 어드민 검색 위 칩 `제목 | 영상 | 핸들` → `GET /admin/api/youtube/search?mode=title|url|handle`. 제목 = 기존 search.list(100 유닛). 영상 = 주소·id(`parseYoutubeUrl`: watch·youtu.be·shorts·music·playlist?list=, list= 가 있으면 재생목록, 믹스 RD… 는 영상)로 videos/playlists.list 1 유닛, 종류 선택 무시(@ 채널 주소면 핸들로). 핸들 = `parseHandle` → channels.list forHandle → 재생목록은 playlists.list channelId, 영상은 업로드 재생목록 playlistItems + videos.list 로 퍼가기 되는 공개 영상만(2~3 유닛). 없는 핸들 404. 테스트 `test/youtube.test.js`. 로컬 .env 에 YOUTUBE_API_KEY 가 없어 실제 유튜브 응답은 서버 배포 후 확인.
- 웹 버전 지원(2026-12-14): 공개 GET API 에 CORS `access-control-allow-origin: *`(server.js onRequest 훅, /admin·/download 제외). `GET /stream/mbc/:channel`(sfm·mfm·chm, `src/stream.js`, no-store) — 브라우저에서 CORS 를 막는 건 MBC 주소 조회 API 하나뿐이라(다른 방송사 조회 API·m3u8 은 모두 허용, 2026-12-14 curl 확인) 주소만 대신 받아 준다. 오디오는 여전히 서버를 거치지 않는다. 로컬 확인 완료, 실서버 배포는 아직.
- 어드민 레이아웃(2026-12-14): 상단 바 고정(로고·로그아웃, 56px) + 왼쪽 세로 메뉴 `#sidebar`(220px, 위 메뉴 `data-tab` 아래에 하위 메뉴 `nav[data-group]` 펼침 — selectTab 그대로) + 본문(가운데, 최대 820px). 760px 미만은 메뉴를 위쪽 가로 줄로. 로그인 화면은 본문만(body.authed 로 구분).
- 어드민 모바일 미리보기(2026-12-14)는 2026-12-22 제거했다(사용자 요청 — 휴대폰 틀·반영 시간 표시·`WEB_APP_URL` 모두). iframe 허용 주소(통합 어드민 허브)는 `src/admin/csp.js`. 앱(MHz-FE)의 `?preview=1` 모드는 남아 있지만 이제 쓰는 곳이 없다.
- FAQ 어드민 관리(2026-12-16): 운영 `/faqs` 에 003 의 FAQ 8개가 두 번(id 1~8, 9~16) 들어가 앱에 질문이 두 개씩 보였다(샘플 의도 아님, 마이그레이션 중복 실행). `011_faq_admin.sql` 이 질문·답변이 같은 행은 id 가 작은 것만 남기고 `faqs.is_published`(기본 true) 추가. 공개 `GET /faqs`(`src/faqs.js`)는 게시된 것만 sort_order·id 순, no-store(앱 자체 캐시 10분). 어드민 'FAQ' 메뉴(`src/admin/faqs.js`): 추가(맨 아래)·수정·게시 ON/OFF·↑↓ 순서(`PUT /admin/api/faqs/order {ids}` 전체 목록, 다르면 409)·삭제. 테스트 `test/faqs.test.js`, SQL 은 PGlite 로 확인. 서버 배포·migrate 는 아직.
- 팟캐스트 채널(2026-12-22, ASMR → 팟캐스트): 인라이브 인스테이션 17채널을 코드에서 DB `podcast_channels`(`012_podcast_channels.sql`)로 옮겼다 — 뮤직 12 → `music`, ASMR 5 → `asmr`, 노출 여부(music_hidden)·순서(channel_order_*)는 이어받음. 카테고리 `music|economy|drama|novel|ebook|asmr`(뮤직·경제·드라마·소설·e-book·ASMR, `src/music/podcasts.js` = 앱 `src/data/podcasts.ts`). 어드민 '채널 관리 > 팟캐스트 채널'(목록에서 카테고리·노출·순서·수정·삭제, 인라이브 라이브 방송국은 별도 메뉴 '뮤직 라이브'(패널 `music-live`)에서 노출·순서만, 저장은 기존 music_hidden), 추가·수정은 목록 위 '채널 추가' 버튼·'수정'으로 여는 팝업 `#pcDialog`(별도 메뉴 없음). API `src/admin/podcasts.js`, 순서는 `channel-order/podcast`(라이브 방송국은 `music`). 주소 형식은 서버가 받아 보고 판별(stream·hls·pls·rss, https 만·inlive.co.kr 은 http 허용, 내부망 차단, RSS 는 앞 4MB·5초까지만). RSS 는 가장 최근 회차만 재생(에피소드 목록 없음), `GET /podcasts` 요청 때 15분 지난 것만 뒤에서 갱신. `GET /music/settings` 는 예전 앱 호환용. 광고 키 `asmr_audio_ads` 는 이름 그대로 두고 '팟캐스트 광고'(뮤직 외 카테고리)로 쓴다. PGlite 로 migrate·어드민·웹 앱 확인. 서버 배포·migrate 는 아직.
- 다음: 앱 실기기 확인, 3사 외 방송사 편성·선곡 원본 조사
