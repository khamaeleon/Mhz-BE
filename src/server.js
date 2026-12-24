// 메가헤르츠 읽기 전용 API 서버
//
// GET /health                       상태 확인 (DB 연결 포함)
// GET /channels                     채널 목록 + 현재 프로그램 + 최근 선곡
// GET /channels/:id/now             현재·다음 프로그램, 최근 선곡 1건
// GET /schedule?channel=&date=      하루 편성표 (date: YYYY-MM-DD, KST, 없으면 오늘)
// GET /programs/:id                 프로그램 상세 + 다음 방송 시각
// GET /songs?channel=&date=         선곡표
// GET /search?q=                    채널 + 프로그램 검색
// GET /config                       최소 앱 버전, 긴급 공지
// GET /notices, GET /faqs           공지사항, FAQ
// /admin                            어드민 웹페이지·API (src/admin/routes.js, ADMIN_PASSWORD 가 있을 때만)
// /download                         테스트용 Android APK 다운로드 페이지 (src/download/routes.js)
// GET /artwork?src=                 잠금화면·알림 플레이어용 정사각형 아트워크 (src/artwork.js)
// GET /music/inlive/live            인라이브 회원 라이브 방송 목록(공개 방만, 1분 캐시, 어드민에서 숨긴 방송국 제외) — 앱 뮤직 (src/music/inlive.js)
// GET /podcasts                     팟캐스트 채널(카테고리별, 켜진 것만) — 앱 뮤직·팟캐스트 (src/music/podcasts.js)
// GET /music/settings               예전 앱 버전용: 숨긴 인스테이션 id 와 순서 (src/music/instation.js)
// GET /music/youtube                 어드민에서 고른 유튜브 재생목록·영상 (src/music/youtube.js)
// GET /music/youtube/embed/:kind/:id 앱 WebView 용 유튜브 공식 퍼가기 플레이어 페이지 (등록·노출 중인 것만)
// GET /music/youtube/image/:id       어드민에서 바꾼 유튜브 대표 이미지 (src/music/youtube-image.js)
// GET /stream/mbc/:channel          웹(브라우저)용 MBC 스트림 주소 (MBC 조회 API 가 CORS 를 막아서, src/stream.js)

import Fastify from 'fastify';

import adminRoutes from './admin/routes.js';
import artworkRoutes from './artwork.js';
import downloadRoutes from './download/routes.js';
import { pool, query, queryOne } from './db.js';
import { filterHiddenLive } from './music/channels.js';
import { createLiveCache, fetchLiveRooms } from './music/inlive.js';
import { legacySettings } from './music/instation.js';
import podcastRoutes from './music/podcasts.js';
import youtubeImageRoutes from './music/youtube-image.js';
import { EMBED_CSP, embedPage, KINDS, YT_ID_RE } from './music/youtube.js';
import streamRoutes from './stream.js';
import noticeRoutes from './notices.js';
import faqRoutes from './faqs.js';
import { readChannelOrder, sortByChannelOrder } from './channel-order.js';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-z0-9-]{1,40}$/;

function todayKst() {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** Cache-Control 헤더를 붙이고 그대로 돌려준다 */
function cached(reply, seconds, body) {
  reply.header('cache-control', `public, max-age=${seconds}`);
  return body;
}

function badRequest(reply, message) {
  return reply.code(400).send({ error: message });
}

const CURRENT_SLOT = `
  select s.title, s.starts_at, s.ends_at,
         p.id as program_id, p.title as program_title, p.thumbnail_url
    from schedule_slots s
    left join programs p on p.id = s.program_id
   where s.channel_id = c.id and s.starts_at <= now() and s.ends_at > now()
   order by s.starts_at desc
   limit 1`;

const LATEST_SONG = `
  select title, artist, played_at
    from songs
   where channel_id = c.id and played_at > now() - interval '3 hours'
   order by played_at desc
   limit 1`;

// 웹 버전이 브라우저에서 공개 API 를 읽을 수 있게 CORS 허용(쿠키 없는 읽기 전용이라 * 로 충분).
// 어드민·다운로드는 제외 — 어드민은 따로 Origin 을 검사한다.
app.addHook('onRequest', async (req, reply) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return;
  if (req.url.startsWith('/admin') || req.url.startsWith('/download')) return;
  reply.header('access-control-allow-origin', '*');
});

app.get('/health', async () => {
  await query('select 1');
  return { ok: true };
});

app.get('/channels', async (_req, reply) => {
  const rows = await query(`
    select c.*,
           (select row_to_json(x) from (${CURRENT_SLOT}) x) as now,
           (select row_to_json(y) from (${LATEST_SONG}) y) as latest_song
      from channels c
     where c.is_active
     order by c.sort_order`);
  return cached(reply, 60, rows);
});

app.get('/channels/:id/now', async (req, reply) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return badRequest(reply, '잘못된 채널 id');

  const row = await queryOne(
    `
    select (select row_to_json(x) from (${CURRENT_SLOT}) x) as current,
           (select row_to_json(n) from (
              select s.title, s.starts_at, s.ends_at,
                     p.id as program_id, p.title as program_title, p.thumbnail_url
                from schedule_slots s
                left join programs p on p.id = s.program_id
               where s.channel_id = c.id and s.starts_at > now()
               order by s.starts_at
               limit 1) n) as next,
           (select row_to_json(y) from (
              select title, artist, played_at from songs
               where channel_id = c.id order by played_at desc limit 1) y) as latest_song
      from channels c
     where c.id = $1`,
    [id],
  );
  if (!row) return reply.code(404).send({ error: '채널이 없어요' });
  return cached(reply, 60, row);
});

app.get('/schedule', async (req, reply) => {
  const { channel, date = todayKst() } = req.query;
  if (!channel || !ID_RE.test(channel)) return badRequest(reply, 'channel 이 필요해요');
  if (!DATE_RE.test(date)) return badRequest(reply, 'date 형식은 YYYY-MM-DD 예요');

  const rows = await query(
    `select s.id, s.title, s.starts_at, s.ends_at,
            p.id as program_id, p.title as program_title, p.thumbnail_url
       from schedule_slots s
       left join programs p on p.id = s.program_id
      where s.channel_id = $1 and s.air_date = $2
      order by s.starts_at`,
    [channel, date],
  );
  return cached(reply, 600, rows);
});

app.get('/programs/:id', async (req, reply) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return badRequest(reply, '잘못된 프로그램 id');

  const row = await queryOne(
    `select p.*,
            json_build_object('id', c.id, 'name', c.name, 'frequency', c.frequency) as channel,
            (select row_to_json(a) from (
               select starts_at, ends_at from schedule_slots
                where program_id = p.id and ends_at > now()
                order by starts_at limit 1) a) as next_airing
       from programs p
       join channels c on c.id = p.channel_id
      where p.id = $1`,
    [id],
  );
  if (!row) return reply.code(404).send({ error: '프로그램이 없어요' });
  return cached(reply, 600, row);
});

app.get('/songs', async (req, reply) => {
  const { channel, date = todayKst() } = req.query;
  if (!channel || !ID_RE.test(channel)) return badRequest(reply, 'channel 이 필요해요');
  if (!DATE_RE.test(date)) return badRequest(reply, 'date 형식은 YYYY-MM-DD 예요');

  const rows = await query(
    `select id, title, artist, played_at, program_id
       from songs
      where channel_id = $1
        and played_at >= ($2::date)::timestamp at time zone 'Asia/Seoul'
        and played_at <  ($2::date + 1)::timestamp at time zone 'Asia/Seoul'
      order by played_at desc`,
    [channel, date],
  );
  return cached(reply, 60, rows);
});

app.get('/search', async (req, reply) => {
  const q = String(req.query.q ?? '').trim().slice(0, 50);
  if (!q) return { channels: [], programs: [] };
  // LIKE 특수문자는 이스케이프해서 글자 그대로 검색
  const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

  const [channels, programs] = await Promise.all([
    query(
      `select id, name, frequency, frequency_band, logo_url from channels
        where is_active and name ilike $1 order by sort_order`,
      [pattern],
    ),
    query(
      `select p.id, p.title, p.thumbnail_url,
              json_build_object('id', c.id, 'name', c.name) as channel
         from programs p join channels c on c.id = p.channel_id
        where p.title ilike $1
        order by p.title
        limit 30`,
      [pattern],
    ),
  ]);
  return { channels, programs };
});

app.get('/config', async (_req, reply) => {
  const rows = await query('select key, value from app_config');
  return cached(reply, 300, Object.fromEntries(rows.map((r) => [r.key, r.value])));
});

await app.register(noticeRoutes, { query });

await app.register(faqRoutes, { query });

// 인라이브 라이브 방송 목록. 사이트에서 받는 데 2초쯤 걸려서 1분 동안 같은 목록을 돌려준다(받다 실패하면 지난 목록)
const inliveLive = createLiveCache(fetchLiveRooms, { ttlMs: 60_000 });

const hiddenIds = async (kind) =>
  new Set((await query('select ref_id from music_hidden where kind = $1', [kind])).map((r) => r.ref_id));

app.get('/music/inlive/live', async (req, reply) => {
  try {
    const rooms = await inliveLive.get();
    const order = await readChannelOrder(query, 'music');
    return cached(reply, 60, { rooms: sortByChannelOrder(filterHiddenLive(rooms, await hiddenIds('live')), order, (r) => `inlive-live-${r.id}`) });
  } catch (err) {
    req.log.warn({ err }, 'inlive 라이브 목록을 받지 못했어요');
    return reply.code(502).send({ error: '인라이브 방송 목록을 받지 못했어요' });
  }
});

await app.register(podcastRoutes, { query });

// 예전 앱 버전(인스테이션이 앱에 고정된 버전)용. 새 앱은 GET /podcasts 를 쓴다
app.get('/music/settings', async (_req, reply) => {
  return cached(reply, 60, legacySettings(await query('select id, category from podcast_channels where is_active order by sort_order, id')));
});

app.get('/music/youtube', async (_req, reply) => {
  const rows = await query(
    `select id, kind, yt_id, title, channel_title, thumbnail_url
       from music_youtube where is_active order by sort_order, id`,
  );
  return cached(reply, 60, rows);
});

app.get('/music/youtube/embed/:kind/:id', async (req, reply) => {
  const { kind, id } = req.params;
  if (!KINDS.includes(kind) || !YT_ID_RE.test(id)) return reply.code(400).send({ error: '잘못된 주소' });
  // 아무 영상이나 띄우는 페이지가 되지 않게, 어드민에서 등록해 켜 둔 것만
  const row = await queryOne('select 1 from music_youtube where kind = $1 and yt_id = $2 and is_active', [kind, id]);
  if (!row) return reply.code(404).send({ error: '없는 항목이에요' });
  reply.header('content-security-policy', EMBED_CSP);
  reply.header('cache-control', 'public, max-age=300');
  return reply.type('text/html; charset=utf-8').send(embedPage({ kind, ytId: id }));
});

await app.register(adminRoutes, { getLiveRooms: () => inliveLive.get() });
await app.register(downloadRoutes);
await app.register(artworkRoutes);
await app.register(streamRoutes);
await app.register(youtubeImageRoutes, { query });

app.setErrorHandler((err, req, reply) => {
  req.log.error(err);
  reply.code(err.statusCode && err.statusCode < 500 ? err.statusCode : 500).send({ error: '서버 오류' });
});

const close = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 4100) });
