// 팟캐스트 채널: 어드민에서 주소로 등록한 채널(podcast_channels). 기존 인라이브 인스테이션 17채널도 여기 있다.
// 주소 형식은 등록할 때 서버가 직접 받아 보고 판별한다: 스트림 · HLS · PLS · RSS(가장 최근 회차를 재생).
// 오디오는 서버를 거치지 않는다 — 판별할 때만 앞부분을 확인하고 끊는다.

import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

import { decodeEntities } from './youtube.js';

/** 카테고리(표시 순서). 앱 MHz-FE src/data/podcasts.ts 와 같게 유지한다 */
export const PODCAST_CATEGORIES = [
  { id: 'music', label: '뮤직' },
  { id: 'economy', label: '경제' },
  { id: 'drama', label: '드라마' },
  { id: 'novel', label: '소설' },
  { id: 'ebook', label: 'e-book' },
  { id: 'asmr', label: 'ASMR' },
];
export const CATEGORY_IDS = new Set(PODCAST_CATEGORIES.map((c) => c.id));

const TIMEOUT_MS = 8000;
// 회차가 아주 많은 RSS(20MB 넘는 것도 있다)는 앞부분만 읽는다 — 보통 최근 회차가 먼저 나온다
const MAX_BYTES = 4 * 1024 * 1024;
const READ_MS = 5000;
const MAX_REDIRECTS = 5;
const RSS_REFRESH_MINUTES = 15;

/** 사용자에게 그대로 보여 줄 수 있는 오류 */
export class SourceError extends Error {}

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]])
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) blocked.addSubnet(net, bits, 'ipv6');
const isBlocked = (address) => blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');

/** 앱이 재생할 수 있는 주소만: https, 또는 앱이 http 를 예외로 연 inlive.co.kr (app.json ATS 예외) */
export function parseSourceUrl(input) {
  let url;
  try {
    url = new URL(String(input ?? '').trim());
  } catch {
    throw new SourceError('주소 형식이 올바르지 않아요 (예: https://example.com/feed.xml)');
  }
  if (url.username || url.password) throw new SourceError('아이디·비밀번호가 들어간 주소는 쓸 수 없어요');
  if (url.href.length > 1000) throw new SourceError('주소가 너무 길어요');
  const inlive = /(^|\.)inlive\.co\.kr$/i.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && inlive))
    throw new SourceError('https 주소만 쓸 수 있어요 (iOS 가 http 재생을 막아요. inlive.co.kr 만 예외)');
  return url;
}

/** 서버 안쪽 망(사설 IP 등)으로는 요청하지 않는다 */
async function assertPublic(url, lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses;
  try {
    addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  } catch {
    throw new SourceError('주소의 서버를 찾지 못했어요');
  }
  if (!addresses.length || addresses.some((a) => isBlocked(a.address))) throw new SourceError('쓸 수 없는 주소예요');
}

async function open(input, { fetchFn, lookup, signal }) {
  let url = parseSourceUrl(input);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    await assertPublic(url, lookup);
    const res = await fetchFn(url.href, { redirect: 'manual', signal, headers: { 'user-agent': 'MHz-Podcast/1.0', accept: '*/*' } });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) return res;
    await res.body?.cancel().catch(() => {});
    url = parseSourceUrl(new URL(location, url).href);
  }
  throw new SourceError('주소가 너무 많이 옮겨 다녀요');
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return null;
  const text = m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeEntities(text).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || null;
};
const attr = (el, name) => {
  const m = el.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? decodeEntities(m[1] ?? m[2]) : null;
};
/** http 로 적힌 이미지·음원은 https 로 바꿔 쓴다(iOS ATS) */
const toHttps = (value) => {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
};

/** 팟캐스트 RSS → 채널 정보와 가장 최근 회차. RSS 가 아니면 null */
export function parseFeed(xml) {
  if (!/<rss[\s>]/i.test(xml)) return null;
  const itemsAt = xml.search(/<item[\s>]/i);
  const head = itemsAt < 0 ? xml : xml.slice(0, itemsAt);
  let episode = null;
  for (const [item] of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const enclosure = item.match(/<enclosure\s[^>]*>/i)?.[0];
    const url = enclosure && toHttps(attr(enclosure, 'url'));
    const type = enclosure && attr(enclosure, 'type');
    if (!url || (type && !/^(audio\/|application\/octet-stream)/i.test(type))) continue;
    const time = Date.parse(tag(item, 'pubDate') ?? '');
    const at = Number.isFinite(time) ? new Date(time).toISOString() : null;
    if (!episode || (at && (!episode.at || at > episode.at))) episode = { title: tag(item, 'title') ?? '최근 회차', url, at };
  }
  const itunes = head.match(/<itunes:image\s[^>]*>/i)?.[0];
  const image = head.match(/<image[\s>][\s\S]*?<\/image>/i)?.[0];
  return {
    title: tag(head.replace(/<image[\s>][\s\S]*?<\/image>/gi, ''), 'title'),
    description: (tag(head, 'description') ?? tag(head, 'itunes:summary'))?.slice(0, 500) ?? null,
    image: toHttps((itunes && attr(itunes, 'href')) || (image && tag(image, 'url'))),
    episode,
  };
}

/**
 * 주소를 받아 보고 형식을 판별한다.
 * → { type: 'stream'|'hls'|'pls'|'rss', url, title, description, image, episode }
 */
export async function inspectSource(input, { fetchFn = fetch, lookup = dnsLookup } = {}) {
  const url = parseSourceUrl(input).href;
  const found = (type, extra = {}) => ({ type, url, title: null, description: null, image: null, episode: null, ...extra });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await open(url, { fetchFn, lookup, signal: abort.signal });
    if (!res.ok) throw new SourceError(`주소에서 오류를 돌려줬어요 (HTTP ${res.status})`);
    const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (/^(audio|video)\//.test(mime) && !/mpegurl|scpls/.test(mime)) return found('stream', { title: res.headers.get('icy-name') });
    if (!res.body) throw new SourceError('주소의 내용이 비어 있어요');

    const startedAt = Date.now();
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      chunks.push(chunk);
      size += chunk.length;
      // 글자로 된 목록·RSS 가 아니면 더 받지 않는다
      if (chunks.length === 1 && !/^(\uFEFF)?\s*(<|#EXTM3U|\[playlist\])/i.test(Buffer.from(chunk).toString('utf8'))) {
        if (mime === 'application/octet-stream' || mime === 'application/ogg') return found('stream');
        break;
      }
      if (size > MAX_BYTES || Date.now() - startedAt > READ_MS) break;
    }
    const bytes = Buffer.concat(chunks);
    const encoding = bytes.subarray(0, 200).toString('latin1').match(/encoding=["']([\w-]+)["']/i)?.[1] ?? 'utf-8';
    let text;
    try { text = new TextDecoder(encoding).decode(bytes); } catch { text = bytes.toString('utf8'); }

    if (/^\s*#EXTM3U/.test(text)) {
      if (text.includes('#EXT-X-')) return found('hls');
      throw new SourceError('일반 m3u 재생 목록은 쓸 수 없어요. 안에 적힌 스트림 주소를 넣어 주세요');
    }
    if (/^\s*\[playlist\]/i.test(text)) {
      const file = text.match(/^File1=(\S+)\s*$/im)?.[1];
      if (!file) throw new SourceError('PLS 에 재생할 주소가 없어요');
      parseSourceUrl(file);
      return found('pls', { title: text.match(/^Title1=(.+)$/im)?.[1].trim() ?? null });
    }
    const feed = parseFeed(text);
    if (feed) {
      if (!feed.episode) throw new SourceError('RSS 에 재생할 수 있는 오디오 회차가 없어요');
      return found('rss', feed);
    }
    throw new SourceError('재생할 수 있는 주소가 아니에요. 오디오 스트림(MP3·AAC·m3u8·pls)이나 팟캐스트 RSS 주소를 넣어 주세요');
  } catch (err) {
    if (err instanceof SourceError) throw err;
    if (abort.signal.aborted) throw new SourceError('주소가 8초 안에 응답하지 않았어요');
    // SHOUTcast v1(인라이브)은 'ICY 200 OK' 로 답해서 fetch 가 HTTP 로 읽지 못한다 → 스트림
    if (err?.cause?.name === 'HTTPParserError' && /HPE_INVALID_CONSTANT|Expected HTTP/.test(`${err.cause.code} ${err.cause.message}`)) return found('stream');
    throw new SourceError('주소에 연결하지 못했어요');
  } finally {
    clearTimeout(timer);
    abort.abort(); // 끝나지 않는 스트림을 끊는다
  }
}

/** 앱 응답용. RSS 는 가장 최근 회차를 바로 재생할 주소로 준다 */
export function publicChannel(row) {
  const rss = row.source_type === 'rss';
  return {
    id: row.id,
    category: row.category,
    name: row.name,
    short_name: row.short_name,
    description: row.description,
    cover_url: row.cover_url,
    source_type: row.source_type,
    url: rss ? row.episode_url : row.url,
    episode_title: rss ? row.episode_title : null,
  };
}

/** GET /podcasts. RSS 최근 회차는 응답과 별개로 뒤에서 갱신한다(실패하면 지난 회차 유지) */
export default async function podcastRoutes(app, { query, inspect = inspectSource }) {
  let refreshing = false;
  async function refreshFeeds(log) {
    if (refreshing) return;
    refreshing = true;
    try {
      const rows = await query(
        `select id, url from podcast_channels
          where source_type = 'rss' and is_active and (checked_at is null or checked_at < now() - interval '${RSS_REFRESH_MINUTES} minutes')
          order by checked_at nulls first limit 20`,
      );
      for (const row of rows) {
        const episode = await inspect(row.url).then((s) => s.episode, (err) => {
          log.warn({ id: row.id, message: err.message }, '팟캐스트 RSS 를 갱신하지 못했어요');
          return null;
        });
        await query(
          `update podcast_channels
              set checked_at = now(), episode_title = coalesce($2, episode_title), episode_url = coalesce($3, episode_url), episode_at = coalesce($4, episode_at)
            where id = $1 and url = $5`,
          [row.id, episode?.title ?? null, episode?.url ?? null, episode?.at ?? null, row.url],
        );
      }
    } catch (err) {
      log.warn({ err }, '팟캐스트 RSS 갱신 실패');
    } finally {
      refreshing = false;
    }
  }

  app.get('/podcasts', async (req, reply) => {
    const rows = await query('select * from podcast_channels where is_active order by sort_order, id');
    if (rows.some((r) => r.source_type === 'rss')) void refreshFeeds(req.log);
    reply.header('cache-control', 'public, max-age=60');
    return { categories: PODCAST_CATEGORIES, channels: rows.map(publicChannel).filter((c) => c.url) };
  });
}
