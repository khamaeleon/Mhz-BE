// 어드민 웹페이지와 API (/admin)
//
// GET  /admin                         어드민 페이지(HTML)
// POST /admin/api/login {password}    로그인 → 서명된 세션 쿠키(12시간)
// POST /admin/api/logout
// GET  /admin/api/settings            고칠 수 있는 설정(audio_ads, admob_units) — 빠진 항목은 기본값 + 채널 목록
// PUT  /admin/api/settings/:key       설정 저장 (검사 후 app_config 에 upsert)
// GET  /admin/api/audio-ad-test?mediaScriptNo=   oaple 광고 응답 확인(노출 보고는 하지 않음)
// GET  /admin/api/apk                 지금 올라간 테스트 APK 정보
// POST /admin/api/apk/start {size, version} → {id, chunkSize}   APK 올리기 시작
// PUT  /admin/api/apk/chunk?id=&offset=  (application/octet-stream, 768KB 이하) 조각 이어 붙이기
// POST /admin/api/apk/finish {id}     다 받았으면 공개 다운로드(GET /download)의 파일을 바꾼다
//   조각으로 나누는 이유: 앞단 nginx 의 요청 크기 제한(기본 1MB)을 설정 변경 없이 피하려고
// GET  /admin/splash-options          앱 스플래시 시안(1·3·4번) 페이지 — 로그인 필요, ?download=1 내려받기
// GET  /admin/api/channels            채널 목록(활성 여부 포함)
// PUT  /admin/api/channels/:id {is_active}   채널 켜기/끄기 — 끄면 GET /channels·검색·수집에서 빠지고 앱 목록에서 숨는다
// /admin/api/notices..., /admin/api/faqs...   공지사항·FAQ 작성·수정·게시·순서 (src/admin/notices.js, faqs.js)
// /admin/api/youtube...               유튜브 검색·등록·노출 관리 (src/admin/youtube.js)
// /admin/api/music-channels...        인스테이션·인라이브 라이브 켜기/끄기 (src/admin/music.js)
// 왼쪽 모바일 미리보기: WEB_APP_URL(기본 https://mhz.adpilot.co.kr)의 웹 앱을 iframe 으로 (src/admin/preview.js)
//
// 로그인: .env 의 ADMIN_PASSWORD 하나. 없으면 어드민 전체를 닫는다(404).
// 세션 쿠키는 HttpOnly·SameSite=Strict·Path=/admin, https 로 들어오면 Secure. 비밀번호를 바꾸면 기존 세션은 모두 무효.
// 로그인 실패는 IP 당 15분에 10번까지.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { adminCsp, hubOrigins, webAppOrigin } from './preview.js';
import { readFile } from 'node:fs/promises';

import { query } from '../db.js';
import { appendChunk, CHUNK_MAX, currentApk, finishUpload, startUpload } from '../download/store.js';
import { DEFAULTS, EDITABLE_KEYS, validate, withDefaults } from './settings.js';
import musicAdminRoutes from './music.js';
import adChannelRoutes from './ad-channels.js';
import channelOrderRoutes from './channel-order.js';
import noticeAdminRoutes from './notices.js';
import faqAdminRoutes from './faqs.js';
import youtubeAdminRoutes from './youtube.js';

const PAGE = readFileSync(new URL('./page.html', import.meta.url), 'utf8');
// 앱과 같은 로고(MHz-FE assets/logo.png, icon.png 를 64px 로 줄인 favicon) — 로고를 바꾸면 여기도 같이
const LOGO = readFileSync(new URL('./logo.png', import.meta.url));
const FAVICON = readFileSync(new URL('./favicon.png', import.meta.url));
// 앱 스플래시 시안(1·3·4번) — 배경·로고를 안에 넣은 단일 HTML(MHz-FE assets/design/splash-bg/splash-options-1-3-4.html 복사본).
// 시안을 바꾸면 그 파일을 다시 복사한다. 로그인해야 볼 수 있다
const SPLASH_OPTIONS = readFileSync(new URL('./splash-options.html', import.meta.url));
const SPLASH_PATH = '/admin/splash-options';
// 시안 페이지는 스크립트·스타일·이미지를 모두 안에 담고 있어 밖으로 나가는 요청이 없다. 어드민 안 iframe 에만 넣을 수 있다
const SPLASH_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
/** '채널 URL' 탭 문서(채널별 미디어·편성표·선곡표 원본 URL 샘플). Dockerfile 이 docs 폴더를 같이 넣는다 */
const CHANNEL_URLS_DOC = new URL('../../docs/channels-sample.md', import.meta.url);
const COOKIE = 'mhz_admin';
const SESSION_MS = 12 * 3600_000;
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_FAILS = 10;

const sha256 = (s) => createHash('sha256').update(s).digest();

export default async function adminRoutes(app, { getLiveRooms = async () => [] } = {}) {
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (password.length < 8) {
    app.log.warn('ADMIN_PASSWORD 가 없거나 8자보다 짧아서 /admin 을 열지 않아요');
    return;
  }
  const secret = process.env.ADMIN_SESSION_SECRET || `mhz-admin:${sha256(password).toString('hex')}`;
  const sign = (payload) => createHmac('sha256', secret).update(payload).digest('base64url');

  /* ---------- 세션 ---------- */

  const makeToken = () => {
    const exp = String(Date.now() + SESSION_MS);
    return `${exp}.${sign(exp)}`;
  };

  const readCookie = (req) => {
    const raw = req.headers.cookie ?? '';
    for (const part of raw.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return v.join('=');
    }
    return null;
  };

  const validToken = (token) => {
    if (!token) return false;
    const [exp, sig] = token.split('.');
    if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
    const want = Buffer.from(sign(exp));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  };

  const isHttps = (req) => req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';

  const setCookie = (req, reply, value, maxAgeSec) => {
    const attrs = [`${COOKIE}=${value}`, 'Path=/admin', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
    if (isHttps(req)) attrs.push('Secure');
    reply.header('set-cookie', attrs.join('; '));
  };

  const clientIp = (req) => String(req.headers['x-forwarded-for'] ?? req.ip).split(',')[0].trim();

  /* ---------- 공통 헤더 ---------- */

  app.addHook('onSend', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    // 어드민 페이지는 CSP frame-ancestors 로 허브만 허용한다(x-frame-options 는 특정 주소 허용이 안 돼서 뺀다)
    // 스플래시 시안 페이지는 어드민 안 iframe 으로 보여 주므로 같은 주소에서만 허용
    const path = req.url.split('?')[0];
    if (path === SPLASH_PATH) reply.header('x-frame-options', 'SAMEORIGIN');
    else if (path !== '/admin') reply.header('x-frame-options', 'DENY');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
  });

  // 로그인 외 API 는 세션 필요. 다른 사이트에서 보낸 쓰기 요청은 Origin 으로 한 번 더 막는다
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/admin/api/') || req.url.startsWith('/admin/api/login')) return;
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) return reply.code(403).send({ error: '허용되지 않은 요청이에요' });
    }
    if (!validToken(readCookie(req))) return reply.code(401).send({ error: '로그인이 필요해요' });
  });

  /* ---------- 페이지 ---------- */

  // 미리보기로 띄울 웹 앱 주소(origin 만 — 따옴표 등이 들어갈 수 없다)를 페이지의 meta 에 넣는다
  const webOrigin = webAppOrigin(process.env.WEB_APP_URL);
  const page = PAGE.replace('__WEB_APP_ORIGIN__', webOrigin);
  const csp = adminCsp(webOrigin, hubOrigins(process.env.ADMIN_HUB_ORIGINS));

  app.get('/admin', async (_req, reply) => {
    reply.header('content-security-policy', csp);
    return reply.type('text/html; charset=utf-8').send(page);
  });
  app.get('/admin/', async (_req, reply) => reply.redirect('/admin'));
  app.get('/admin/logo.png', async (_req, reply) => reply.type('image/png').send(LOGO));
  app.get('/admin/favicon.png', async (_req, reply) => reply.type('image/png').send(FAVICON));
  // 스플래시 시안: 가이드 > 스플래시 시안 탭의 iframe·새 창. ?download=1 이면 파일로 내려받기
  app.get(SPLASH_PATH, async (req, reply) => {
    if (!validToken(readCookie(req))) return reply.code(401).type('text/plain; charset=utf-8').send('로그인이 필요해요');
    reply.header('content-security-policy', SPLASH_CSP);
    if (req.query?.download === '1') reply.header('content-disposition', 'attachment; filename="mhz-splash-options-1-3-4.html"');
    return reply.type('text/html; charset=utf-8').send(SPLASH_OPTIONS);
  });

  /* ---------- 로그인 ---------- */

  const fails = new Map(); // ip → { count, since }

  app.post('/admin/api/login', async (req, reply) => {
    const ip = clientIp(req);
    const f = fails.get(ip);
    if (f && Date.now() - f.since < LOGIN_WINDOW_MS && f.count >= LOGIN_MAX_FAILS) {
      return reply.code(429).send({ error: '로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요' });
    }
    const given = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!timingSafeEqual(sha256(given), sha256(password))) {
      const next = f && Date.now() - f.since < LOGIN_WINDOW_MS ? { ...f, count: f.count + 1 } : { count: 1, since: Date.now() };
      fails.set(ip, next);
      req.log.warn({ ip }, '어드민 로그인 실패');
      return reply.code(401).send({ error: '비밀번호가 맞지 않아요' });
    }
    fails.delete(ip);
    setCookie(req, reply, makeToken(), SESSION_MS / 1000);
    req.log.info({ ip }, '어드민 로그인');
    return { ok: true };
  });

  app.post('/admin/api/logout', async (req, reply) => {
    setCookie(req, reply, '', 0);
    return { ok: true };
  });

  app.get('/admin/api/session', async () => ({ ok: true }));

  /* ---------- 설정 ---------- */

  const listChannels = () =>
    query('select id, name, broadcaster, is_active from channels order by sort_order, id');

  app.get('/admin/api/settings', async () => {
    const rows = await query('select key, value from app_config where key = any($1)', [EDITABLE_KEYS]);
    const channels = await listChannels();
    const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const out = {};
    for (const key of EDITABLE_KEYS) out[key] = withDefaults(key, stored[key] ?? (key === 'asmr_audio_ads' ? stored.music_audio_ads : undefined));
    return { settings: out, defaults: DEFAULTS, saved: Object.keys(stored), channels };
  });

  app.put('/admin/api/settings/:key', async (req, reply) => {
    const { key } = req.params;
    if (!EDITABLE_KEYS.includes(key)) return reply.code(404).send({ error: '없는 설정이에요' });
    const channelIds = (await listChannels()).map((c) => c.id);
    const { error, value } = validate(key, req.body, { channelIds });
    if (error) return reply.code(400).send({ error });
    await query(
      `insert into app_config (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value`,
      [key, JSON.stringify(value)],
    );
    req.log.info({ ip: clientIp(req), key, value }, '어드민 설정 저장');
    return { ok: true, value };
  });

  /* ---------- 채널 활성화 ---------- */

  // 카드에 쓰는 지금 방송(프로그램 제목·이미지)과 채널 아트(짧은 이름·색)도 같이 준다
  app.get('/admin/api/channels', async () => ({
    channels: await query(
      `select c.id, c.name, c.short_name, c.colors, c.broadcaster, c.frequency, c.frequency_band, c.is_active, c.sort_order,
              (select row_to_json(x) from (
                 select coalesce(p.title, s.title) as title, p.thumbnail_url
                   from schedule_slots s left join programs p on p.id = s.program_id
                  where s.channel_id = c.id and s.starts_at <= now() and s.ends_at > now()
                  order by s.starts_at desc limit 1) x) as now
         from channels c
        order by c.sort_order, c.id`,
    ),
  }));

  app.put('/admin/api/channels/:id', async (req, reply) => {
    const { id } = req.params;
    const isActive = req.body?.is_active;
    if (typeof isActive !== 'boolean') return reply.code(400).send({ error: '활성 여부(is_active)가 올바르지 않아요' });
    const rows = await query(
      'update channels set is_active = $2, updated_at = now() where id = $1 returning id, name, is_active',
      [id, isActive],
    );
    if (!rows[0]) return reply.code(404).send({ error: '없는 채널이에요' });
    req.log.info({ ip: clientIp(req), id, isActive }, '어드민 채널 활성 변경');
    return { ok: true, channel: rows[0] };
  });

  /* ---------- 유튜브 (검색·등록) ---------- */

  await app.register(channelOrderRoutes, { query });
  await app.register(adChannelRoutes, { query, getLiveRooms });
  await app.register(noticeAdminRoutes, { query });
  await app.register(faqAdminRoutes, { query });
  await app.register(youtubeAdminRoutes, { query });

  /* ---------- 뮤직 채널 (인스테이션·인라이브 라이브 켜기/끄기) ---------- */

  await app.register(musicAdminRoutes, { query, getLiveRooms });

  /* ---------- oaple 광고 응답 확인 ---------- */

  app.get('/admin/api/audio-ad-test', async (req, reply) => {
    const id = String(req.query.mediaScriptNo ?? '').trim();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return reply.code(400).send({ error: '지면 ID 형식이 아니에요' });
    const url = `https://dsp.oaple.co.kr/audio/ad?mediaScriptNo=${encodeURIComponent(id)}&output=xml`;
    let xml;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return { ok: false, message: `광고 서버 응답 오류 (HTTP ${res.status})` };
      xml = await res.text();
    } catch {
      return { ok: false, message: '광고 서버에 연결하지 못했어요' };
    }
    // 노출(Impression) URL 은 부르지 않는다. 확인용으로 제목·길이·파일 주소만 꺼낸다
    const text = (tag) => {
      const m = xml.match(new RegExp(`<${tag}\\b[^>]*>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))\\s*</${tag}>`));
      return (m?.[1] ?? m?.[2] ?? '').trim() || null;
    };
    const mediaUrl = text('MediaFile');
    if (!mediaUrl) return { ok: false, message: '지금 내려줄 광고가 없어요(빈 응답)' };
    return { ok: true, title: text('AdTitle'), duration: text('Duration'), mediaUrl };
  });

  /* ---------- 테스트 APK 올리기 ---------- */

  // 조각은 바이너리 그대로 받는다(이 플러그인 안에서만)
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: CHUNK_MAX + 1024 }, (_req, body, done) =>
    done(null, body),
  );

  app.get('/admin/api/apk', async () => ({ apk: await currentApk() }));

  /* ---------- 채널 URL 문서 ---------- */

  app.get('/admin/api/channel-urls', async (_req, reply) => {
    try {
      return { markdown: await readFile(CHANNEL_URLS_DOC, 'utf8') };
    } catch {
      return reply.code(404).send({ error: '문서(docs/channels-sample.md)가 없어요' });
    }
  });

  app.post('/admin/api/apk/start', async (req, reply) => {
    const r = await startUpload({ size: req.body?.size, version: req.body?.version });
    if (r.error) return reply.code(400).send({ error: r.error });
    return r;
  });

  app.put('/admin/api/apk/chunk', async (req, reply) => {
    const id = String(req.query.id ?? '');
    const offset = Number(req.query.offset);
    const r = await appendChunk(id, offset, req.body);
    if (r.error) return reply.code(400).send({ error: r.error });
    return r;
  });

  app.post('/admin/api/apk/finish', async (req, reply) => {
    const r = await finishUpload(String(req.body?.id ?? ''));
    if (r.error) return reply.code(400).send({ error: r.error });
    req.log.info({ ip: clientIp(req), apk: r.meta }, '어드민 APK 올림');
    return { ok: true, apk: r.meta };
  });
}
