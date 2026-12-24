# 메가헤르츠 (MHz) — Backend

메가헤르츠 앱([MHz-FE](https://github.com/khamaeleon/MHz-FE))에 편성표·선곡표·검색 데이터를 내려주는 Node.js API 서버입니다.

- 오디오 스트림은 앱이 방송사에서 직접 받고, 서버는 방송 정보만 모아서 나눠줍니다.
- 즐겨찾기·설정은 앱(기기)에 저장하므로 로그인이 없습니다.

## 구성

```
DailyNews 서버 (EC2)                 DB 서버 (EC2-AdPilot-DB)
┌──────────────────────────┐        ┌──────────────────────┐
│ nginx → api 컨테이너     │──VPC──▶│ PostgreSQL 17        │
│ crawler 컨테이너(수집기) │        │  DB: mhz / mhz_app   │
└──────────────────────────┘        └──────────────────────┘
```

```
db/migrations/001_init.sql   # 테이블 8개
db/seed.sql                  # 채널 8개, 앱 설정 기본값
scripts/migrate.js           # 마이그레이션 + seed 적용 (여러 번 실행해도 안전)
src/server.js                # API (Fastify)
src/crawl/run.js             # 수집기 1회 실행
src/crawl/scheduler.js       # 수집 일정 (crawler 컨테이너)
Dockerfile, docker-compose.yml
src/crawl/sources/*.js       # 방송사별 수집 로직 (TODO)
deploy/nginx-mhz.conf        # nginx 프록시 예시
```

## API

| 엔드포인트 | 응답 | 캐시 |
| --- | --- | --- |
| `GET /health` | DB 연결 확인 | 없음 |
| `GET /channels` | 채널 목록 + 현재 프로그램 + 최근 선곡 | 1분 |
| `GET /channels/:id/now` | 현재·다음 프로그램, 최근 선곡 1건 | 1분 |
| `GET /schedule?channel=&date=` | 하루 편성표 (date 생략 시 오늘, KST) | 10분 |
| `GET /programs/:id` | 프로그램 상세 + 다음 방송 시각 | 10분 |
| `GET /songs?channel=&date=` | 선곡표 | 1분 |
| `GET /search?q=` | 채널 + 프로그램 검색 | 없음 |
| `GET /config` | 앱 설정 | 5분 |
| `GET /notices` | 공지사항 (중요 우선·최신순) | 없음 |
| `GET /faqs` | FAQ | 5분 |
| `GET /artwork?src=` | 잠금화면·알림 플레이어용 정사각형 아트워크(프로그램 이미지만) | 1일 |
| `GET /download` | 테스트용 Android APK 다운로드 페이지(QR 포함). 파일은 어드민 'APK 배포' 탭에서 올림 | 없음 |

## 설치

### 1. DB 서버: 메가헤르츠 DB 만들기 (한 번만)

Session Manager로 DB 서버에 접속해서:

```bash
sudo -u postgres psql
```
```sql
CREATE ROLE mhz_app LOGIN CONNECTION LIMIT 30;
\password mhz_app
CREATE DATABASE mhz OWNER mhz_app;
REVOKE CONNECT ON DATABASE mhz FROM PUBLIC;
\q
```

DailyNews 서버가 `mhz` DB에 접속할 수 있도록 `pg_hba.conf`에 한 줄 추가합니다. `daily_news` 줄을 참고하면 IP와 인증 방식을 그대로 쓸 수 있어요.

```bash
sudo -u postgres psql -At -c "SHOW hba_file;"     # 파일 위치
sudo grep -n daily /path/to/pg_hba.conf            # daily_news 줄 확인
# 아래 줄을 그 밑에 추가 (IP는 DailyNews 서버 사설 IP)
# host  mhz  mhz_app  <DailyNews 서버 사설 IP>/32  scram-sha-256
sudo -u postgres psql -c "SELECT pg_reload_conf();"
```

보안 그룹은 DailyNews 서버가 이미 5432로 접속하고 있으므로 추가할 필요가 없습니다.

### 2. DailyNews 서버: Docker Compose로 띄우기

Docker와 Docker Compose 플러그인이 필요합니다.

```bash
git clone https://github.com/khamaeleon/MHz-BE.git && cd MHz-BE
cp .env.example .env && vi .env                    # DATABASE_URL 비밀번호 입력
docker compose build
docker compose run --rm api node scripts/migrate.js # 테이블 + 채널 8개 생성 (처음 한 번)
docker compose up -d
curl http://127.0.0.1:4100/health                   # {"ok":true}
curl http://127.0.0.1:4100/channels
```

비밀번호에 `@ : / ? #` 같은 문자가 있으면 `DATABASE_URL`에 넣을 때 URL 인코딩해야 합니다(예: `@` → `%40`).

| 컨테이너 | 하는 일 |
| --- | --- |
| `api` | API 서버. 호스트의 `127.0.0.1:4100`에만 열림 (포트는 `.env`의 `MHZ_PORT`로 변경) |
| `crawler` | 수집기. 선곡표는 5분마다, 편성표는 매일 04:00(KST)과 컨테이너 시작 직후 |

자주 쓰는 명령:

```bash
docker compose logs -f api crawler                 # 로그
git pull && docker compose up -d --build           # 업데이트
docker compose run --rm api node scripts/migrate.js # 스키마가 바뀐 뒤
```

### 3. 외부 공개: `https://mhz.api.adpilot.co.kr`

Route 53 의 `mhz.api.adpilot.co.kr` 은 AdPilot 과 같이 쓰는 AWS ALB 를 가리킨다. ALB 의 ACM 인증서가
`*.api.adpilot.co.kr` 을 포함하므로 HTTPS 는 ALB 가 처리하고, 서버에는 certbot·nginx 가 필요 없다.
ALB 에 "이 호스트 이름은 DailyNews 서버의 MHz API 로" 규칙만 추가한다. AdPilot 기존 규칙은 건드리지 않는다.

1. DailyNews 서버 `.env` 에 `MHZ_BIND=0.0.0.0` 추가 → `docker compose up -d` (API 가 사설 IP:4100 으로도 열림)
2. EC2 → 대상 그룹 생성: 대상 유형 인스턴스, HTTP 4100, 대상 = DailyNews 인스턴스(172.31.7.62),
   상태 검사 경로 `/health`
3. DailyNews 인스턴스 보안 그룹: 인바운드 TCP 4100 을 **ALB 의 보안 그룹에서만** 허용 (0.0.0.0/0 금지)
4. EC2 → 로드 밸런서 → AdPilot ALB → HTTPS:443 리스너 → 규칙 추가:
   조건 `호스트 헤더 = mhz.api.adpilot.co.kr` → 2번 대상 그룹으로 전달. 우선순위는 기존 규칙보다 앞(숫자 작게)
5. 확인: `curl https://mhz.api.adpilot.co.kr/health` → `{"ok":true}`

> 2026-11-26 실제 구성: ALB 가 이 서버 nginx(80)로 보내고, nginx 의 `server_name mhz.api.adpilot.co.kr` 블록이 `127.0.0.1:4100` 으로 넘긴다(`deploy/nginx-mhz.conf` 의 location 부분, certbot 불필요). 이 경우 `MHZ_BIND` 는 127.0.0.1 그대로 둔다.

ALB 를 쓰지 않고 이 서버 nginx 로 받으려면 DNS 를 이 서버 공인 IP 로 바꾸고 `deploy/nginx-mhz.conf` + certbot 을 쓴다.

### 로컬 개발 (도커 없이)

```bash
npm install
cp .env.example .env
npm run migrate && npm run dev
```

## 남은 일

- [x] KBS·MBC·SBS 편성표·선곡표 수집기 (`docs/data-sources.md`)
- [ ] EBS FM 추가
- [ ] ALB 규칙 설정 후 앱 실기기에서 편성·선곡 확인 (앱은 `https://mhz.api.adpilot.co.kr` 로 연결해 둠)

## 공지사항 관리

어드민 `/admin`의 **공지사항** 메뉴에서 **작성** 버튼을 누르면 팝업이 열립니다. 제목·본문·중요 여부를 입력하고 **게시하기**를 누릅니다.
각 공지의 **게시 ON/OFF**로 앱 노출을 변경합니다. OFF 상태에서도 내용은 보관되며 어드민에서 수정할 수 있습니다.
수정·삭제도 같은 화면에서 할 수 있으며, 수정 시 최초 게시일을 유지합니다.
저장한 공지는 공개 `GET /notices`에 반영되고, 앱에서 공지사항 화면을 다시 열면 갱신됩니다.
배포 전 `npm run migrate`로 `009_notice_publication.sql`을 적용해야 합니다. 기존 공지의 게시 상태는 ON으로 유지됩니다.

| API | 기능 |
| --- | --- |
| `GET /admin/api/notices` | 관리용 목록 |
| `POST /admin/api/notices` | 작성 (201) |
| `PUT /admin/api/notices/:id` | 수정 |
| `DELETE /admin/api/notices/:id` | 삭제 |
| `PATCH /admin/api/notices/:id/publication` | 게시 ON/OFF (`{ "is_published": true }`) |

작성·수정 본문: `{ "title": "제목", "body": "본문", "is_pinned": false }`.
제목은 1~200자, 본문은 1~20,000자이며 일반 텍스트로 처리합니다.
모든 관리 API에는 기존 어드민 세션 인증과 쓰기 요청 Origin 검사가 적용됩니다.

## 탭별 프리롤 광고

어드민 **광고 설정** 아래에 **라디오·공통 광고 / 뮤직 광고 / 팟캐스트 광고 / 유튜브뮤직 광고**가 있습니다.
각 탭에서 프리롤 사용 여부, 기본 지면, 채널별 지면, 채널 간 최소 광고 간격(초)을 저장합니다.
빈 채널 지면은 해당 탭의 기본 지면을 사용합니다. 전체 적용과 지면 응답 확인도 지원합니다.

- `audio_ads`: 기존 시작 광고와 라디오 프리롤 (기존 설정 유지).
- `music_audio_ads`: 팟캐스트 '뮤직' 카테고리 채널·라이브 방송국 프리롤.
- `asmr_audio_ads`: 뮤직 외 팟캐스트 카테고리의 프리롤 (키 이름은 저장된 설정을 잇기 위해 그대로).
- `youtube_audio_ads`: 등록된 영상·재생목록별 프리롤.
- `GET /admin/api/ad-channels/music|asmr|youtube`: 인증된 광고 설정용 채널 목록. 종료된 라이브·삭제된 항목의 저장 지면은 유지합니다.
- `PUT /admin/api/settings/music_audio_ads|youtube_audio_ads`: `{ "preroll": { "enabled": true, "media_script_no": "지면ID", "min_interval_sec": 30, "channels": { "채널ID": "채널지면ID" } } }`.

팟캐스트 ID는 `inlive-<번호>`(인스테이션) 또는 `podcast-<번호>`, 라이브는 `inlive-live-<방송국ID>`, 유튜브 ID는 `youtube-video-<영상ID>` 또는 `youtube-playlist-<재생목록ID>`입니다.
제한 시간은 **앱 전체에서 마지막으로 재생된 프리롤 종료 시각**부터 계산하고, 다음에 고르는 탭의 간격을 적용합니다.
예를 들어 뮤직 60초·유튜브뮤직 30초라면, 뮤직 광고 종료 20초 뒤 유튜브를 골라도 광고는 생략됩니다.
0초는 매번 요청하며, 광고가 없거나 재생 시작에 실패한 경우는 제한에 포함하지 않습니다.
앱 자동 재생·잠금화면 조작에는 기존과 같이 프리롤을 요청하지 않습니다.

설정은 기존 `app_config`에 저장합니다. ASMR 분리 시 기존 지면을 보존하기 위해 아래 마이그레이션을 적용합니다.
기본 지면과 기본 간격(10초)은 기존 라디오 프리롤과 같습니다. 변경 사항은 서버 배포와 앱 업데이트 후 적용되며,
설정 변경은 서버 `/config` 캐시(최대 5분)가 지난 뒤 앱을 다시 실행하면 반영됩니다.

ASMR 분리 배포 전 `npm run migrate`로 `010_asmr_audio_ads.sql`을 적용하세요.
기존 뮤직 설정의 사용 여부·기본 지면·광고 간격과 ASMR 채널별 지면을 ASMR 설정으로 복사합니다. 이미 ASMR 설정이 있으면 덮어쓰지 않습니다.

## 채널 관리와 드래그 정렬

채널 관리의 **라디오 / 팟캐스트 / 뮤직 라이브 / 유튜브** 목록은 썸네일·이름·설명·노출 스위치가 있는 같은 가로형 배치입니다.

**팟캐스트 채널**에서 카테고리(뮤직·경제·드라마·소설·e-book·ASMR)·노출·순서를 바꾸고, 목록 위의 **채널 추가** 버튼(팝업)에서 주소로 등록합니다. 인라이브 라이브 방송은 별도 메뉴 **뮤직 라이브**에서 관리하며, 자동으로 받아오는 목록이라 숨기기와 순서만 바꿀 수 있습니다.
오디오 스트림(MP3·AAC)·HLS(m3u8)·PLS·팟캐스트 RSS 를 자동으로 판별하며, RSS 는 가장 최근 회차를 재생합니다. `https`만 가능합니다(`inlive.co.kr`만 `http` 허용).

- `GET /podcasts`: 앱용 목록 (켜진 채널). `GET /music/settings`는 예전 앱 버전용입니다.
- `GET|POST /admin/api/podcasts`, `PUT|DELETE /admin/api/podcasts/:id`, `POST /admin/api/podcasts/inspect`(형식 확인).
- 배포 전 `npm run migrate`로 `012_podcast_channels.sql`을 적용하세요. 기존 17채널의 노출 여부와 순서를 이어받습니다.

왼쪽 손잡이를 마우스나 터치로 드래그하면 바로 저장합니다. 손잡이에 포커스를 두고 위/아래 방향키로도 이동할 수 있습니다.
필터로 일부만 보고 정렬하면 숨겨진 채널 위치를 유지하며, 저장 실패 시 서버 순서를 다시 불러옵니다.

- `GET /admin/api/channel-order/:group`: 저장된 순서 (`radio`, `podcast`, `youtube`, 라이브 방송국은 `music`).
- `PUT /admin/api/channel-order/:group`: `{ "ids": ["채널ID", "..."] }`. 라디오·팟캐스트·유튜브는 전체 목록을 한 SQL로 갱신합니다.
- 라이브 방송국 순서는 `app_config`의 `channel_order_music`에 저장합니다.
- 뮤직 라이브 ID는 `inlive-live-<방송국ID>`, 유튜브 순서 API ID는 `music_youtube.id`의 문자열입니다.
- 앱의 라디오 목록은 `/channels` 순서, 팟캐스트는 `/podcasts` 순서, 라이브는 서버 정렬을 사용합니다.
- 앱의 뮤직 채널·라이브 섹션과 카테고리 분류는 유지되며 각 섹션 안에서 설정한 순서로 표시합니다. 새 채널은 기존 순서 뒤에 붙습니다.
- 라디오 seed 재실행은 관리자 노출 여부와 정렬을 덮어쓰지 않습니다.

서버·앱 업데이트 후 적용되며 목록 캐시와 조회 주기에 따라 반영까지 1~2분 정도 걸릴 수 있습니다.

## 유튜브 채널 이미지 수정

- 배포 전 `npm run migrate`로 `013_youtube_images.sql`을 적용하세요. 적용 전에는 어드민 유튜브 목록이 열리지 않습니다.
- AI 이미지 만들기를 쓰려면 `.env`에 `GEMINI_API_KEY`를 넣고 컨테이너를 다시 만드세요.
