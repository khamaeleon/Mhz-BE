// 유튜브 음악 — 어드민에서 검색해 고른 재생목록·영상을 앱 뮤직 '유튜브'에 보여 준다.
//
// 재생은 유튜브 공식 퍼가기 플레이어로만 한다(YouTube API 정책: 오디오만 떼어 쓰기·백그라운드 재생 금지,
// 플레이어를 가리거나 숨기지 않기). 앱은 이 서버의 /music/youtube/embed 페이지를 WebView 로 띄운다 —
// 퍼가기 플레이어는 어느 사이트(Referer)에서 띄웠는지 알아야 해서, 빈 Referer 인 WebView 대신 우리 도메인 페이지에 넣는다.
//
// 검색은 YouTube Data API v3 search.list (요청 1번에 100 유닛, 기본 하루 10,000 유닛 → 하루 약 100번).
// 키는 .env 의 YOUTUBE_API_KEY.

import { createHash } from 'node:crypto';

const API = 'https://www.googleapis.com/youtube/v3';
const TIMEOUT_MS = 8000;

export const YT_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
export const KINDS = ['playlist', 'video'];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, code) => {
      if (code[0] === '#') {
        const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .trim();
}

const https = (url) => (typeof url === 'string' && url.startsWith('https://') ? url : null);

function bestThumbnail(thumbs = {}) {
  for (const size of ['maxres', 'standard', 'high', 'medium', 'default']) {
    const url = https(thumbs[size]?.url);
    if (url) return url;
  }
  return null;
}

/** search.list 응답 → [{ kind, ytId, title, channelTitle, thumbnail, publishedAt }] (재생목록·영상만) */
export function mapSearchItems(json) {
  const out = [];
  for (const item of json?.items ?? []) {
    const kind = item?.id?.kind === 'youtube#playlist' ? 'playlist' : item?.id?.kind === 'youtube#video' ? 'video' : null;
    if (!kind) continue;
    const ytId = kind === 'playlist' ? item.id.playlistId : item.id.videoId;
    if (!YT_ID_RE.test(String(ytId ?? ''))) continue;
    const s = item.snippet ?? {};
    out.push({
      kind,
      ytId,
      title: decodeEntities(s.title),
      channelTitle: decodeEntities(s.channelTitle),
      thumbnail: bestThumbnail(s.thumbnails),
      publishedAt: s.publishedAt ?? null,
    });
  }
  return out;
}

/** Google API 오류 이유 코드 (SERVICE_DISABLED, API_KEY_SERVICE_BLOCKED, API_KEY_IP_ADDRESS_BLOCKED, quotaExceeded …) */
export function googleErrorReason(json) {
  const err = json?.error ?? {};
  const fromDetails = (err.details ?? []).map((d) => d?.reason).find(Boolean);
  const fromErrors = (err.errors ?? []).map((e) => e?.reason).find(Boolean);
  return fromDetails || fromErrors || err.status || null;
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = googleErrorReason(json);
    const message = json?.error?.message || `YouTube HTTP ${res.status}`;
    throw new Error(reason ? `${message} (${reason})` : message);
  }
  return json;
}

/** 유튜브 검색. 영상은 다른 사이트에 퍼가기가 허용된 것만. 재생목록은 곡 수(itemCount)도 붙인다 */
export async function searchYoutube({ q, type, apiKey, pageToken, fetchFn = fetch }) {
  const params = new URLSearchParams({
    part: 'snippet',
    type,
    q,
    maxResults: '20',
    regionCode: 'KR',
    relevanceLanguage: 'ko',
    safeSearch: 'moderate',
    key: apiKey,
  });
  if (type === 'video') {
    params.set('videoEmbeddable', 'true');
    params.set('videoSyndicated', 'true');
  }
  if (pageToken) params.set('pageToken', pageToken);
  const json = await getJson(fetchFn, `${API}/search?${params}`);
  const items = mapSearchItems(json);

  // 재생목록 곡 수 (1 유닛). 실패해도 검색 결과는 돌려준다
  const playlistIds = items.filter((i) => i.kind === 'playlist').map((i) => i.ytId);
  if (playlistIds.length) {
    try {
      const detail = await getJson(
        fetchFn,
        `${API}/playlists?${new URLSearchParams({ part: 'contentDetails', id: playlistIds.join(','), maxResults: '50', key: apiKey })}`,
      );
      const count = new Map((detail.items ?? []).map((p) => [p.id, p.contentDetails?.itemCount]));
      for (const i of items) if (count.has(i.ytId)) i.itemCount = count.get(i.ytId);
    } catch {
      /* 곡 수 없이 */
    }
  }
  return { items, nextPageToken: json.nextPageToken ?? null };
}

/* ---------- 핸들·주소로 찾기 (검색 100 유닛 대신 1~3 유닛) ---------- */

export const SEARCH_MODES = ['title', 'url', 'handle'];

const HANDLE_RE = /^[A-Za-z0-9._\-·ㄱ-ㆎ가-힣]{3,100}$/;

/** '@name' · 'name' · 'youtube.com/@name/…' → 'name' (아니면 null) */
export function parseHandle(input) {
  let s = String(input ?? '').trim();
  const m = s.match(/youtube\.com\/@([^/?#\s]+)/i);
  if (m) s = m[1];
  else if (/^https?:|\//i.test(s)) return null;
  s = s.replace(/^@/, '');
  try { s = decodeURIComponent(s); } catch { /* 그대로 */ }
  return HANDLE_RE.test(s) ? s : null;
}

/**
 * 유튜브 주소 또는 id → { kind, ytId } (아니면 null)
 * watch?v= · youtu.be/ · shorts/ · embed/ · live/ · music.youtube.com · playlist?list= · 맨 id(영상 11자, 재생목록 PL…/OLAK5uy_…)
 * 영상 주소에 list= 가 함께 있으면 재생목록으로 본다(자동 생성 믹스 RD… 는 퍼가기 대상이 아니라 영상으로).
 */
export function parseYoutubeUrl(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return { kind: 'video', ytId: s };
  if (/^(PL|OLAK5uy_|UU|FL|LL|OL)[A-Za-z0-9_-]{10,62}$/.test(s)) return { kind: 'playlist', ytId: s };
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  if (host !== 'youtube.com' && host !== 'youtu.be' && host !== 'youtube-nocookie.com') return null;
  const list = url.searchParams.get('list');
  if (list && YT_ID_RE.test(list) && !/^RD/.test(list)) return { kind: 'playlist', ytId: list };
  let v = url.searchParams.get('v');
  if (!v && host === 'youtu.be') v = url.pathname.slice(1).split('/')[0];
  if (!v) v = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/)?.[1];
  return v && /^[A-Za-z0-9_-]{11}$/.test(v) ? { kind: 'video', ytId: v } : null;
}

const playlistItem = (p) => ({
  kind: 'playlist',
  ytId: p.id,
  title: decodeEntities(p.snippet?.title),
  channelTitle: decodeEntities(p.snippet?.channelTitle),
  thumbnail: bestThumbnail(p.snippet?.thumbnails),
  publishedAt: p.snippet?.publishedAt ?? null,
  itemCount: p.contentDetails?.itemCount,
});

/** videos.list → 퍼가기 되는 공개 영상만 */
async function embeddableVideos(ids, { apiKey, fetchFn }) {
  if (!ids.length) return [];
  const json = await getJson(
    fetchFn,
    `${API}/videos?${new URLSearchParams({ part: 'snippet,status', id: ids.join(','), maxResults: '50', key: apiKey })}`,
  );
  const byId = new Map((json.items ?? []).map((v) => [v.id, v]));
  return ids
    .map((id) => byId.get(id))
    .filter((v) => v && v.status?.embeddable && v.status?.privacyStatus === 'public')
    .map((v) => ({
      kind: 'video',
      ytId: v.id,
      title: decodeEntities(v.snippet?.title),
      channelTitle: decodeEntities(v.snippet?.channelTitle),
      thumbnail: bestThumbnail(v.snippet?.thumbnails),
      publishedAt: v.snippet?.publishedAt ?? null,
    }));
}

/** 주소·id 하나로 찾기. 퍼가기가 막힌 영상·비공개 재생목록이면 빈 목록 */
export async function lookupYoutube({ kind, ytId, apiKey, fetchFn = fetch }) {
  if (kind === 'video') return { items: await embeddableVideos([ytId], { apiKey, fetchFn }), nextPageToken: null };
  const json = await getJson(
    fetchFn,
    `${API}/playlists?${new URLSearchParams({ part: 'snippet,contentDetails,status', id: ytId, key: apiKey })}`,
  );
  const items = (json.items ?? []).filter((p) => p.status?.privacyStatus !== 'private').map(playlistItem);
  return { items, nextPageToken: null };
}

/**
 * 핸들(@name)의 채널 → 재생목록(type playlist) 또는 최근 올린 영상(type video, 퍼가기 되는 것만).
 * channels.list forHandle 1 유닛 + playlists/playlistItems 1 유닛 (+ videos 1 유닛).
 * 반환 { channel: { id, title, handle } | null, items, nextPageToken } — 없는 핸들이면 channel null.
 */
export async function searchByHandle({ handle, type, apiKey, pageToken, fetchFn = fetch }) {
  const ch = await getJson(
    fetchFn,
    `${API}/channels?${new URLSearchParams({ part: 'snippet,contentDetails', forHandle: `@${handle}`, key: apiKey })}`,
  );
  const c = ch.items?.[0];
  if (!c) return { channel: null, items: [], nextPageToken: null };
  const channel = { id: c.id, title: decodeEntities(c.snippet?.title), handle: c.snippet?.customUrl ?? `@${handle}` };

  if (type === 'playlist') {
    const params = new URLSearchParams({ part: 'snippet,contentDetails', channelId: c.id, maxResults: '20', key: apiKey });
    if (pageToken) params.set('pageToken', pageToken);
    const json = await getJson(fetchFn, `${API}/playlists?${params}`);
    return { channel, items: (json.items ?? []).map(playlistItem), nextPageToken: json.nextPageToken ?? null };
  }

  const uploads = c.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return { channel, items: [], nextPageToken: null };
  const params = new URLSearchParams({ part: 'contentDetails', playlistId: uploads, maxResults: '20', key: apiKey });
  if (pageToken) params.set('pageToken', pageToken);
  const json = await getJson(fetchFn, `${API}/playlistItems?${params}`);
  const ids = (json.items ?? []).map((i) => i.contentDetails?.videoId).filter((id) => YT_ID_RE.test(String(id ?? '')));
  return { channel, items: await embeddableVideos(ids, { apiKey, fetchFn }), nextPageToken: json.nextPageToken ?? null };
}

const watchUrl = (kind, ytId) =>
  kind === 'playlist' ? `https://www.youtube.com/playlist?list=${ytId}` : `https://www.youtube.com/watch?v=${ytId}`;

/** 다른 사이트에 퍼가기가 되는지 (oEmbed: 되면 200 + 제목, 막혀 있으면 401·403, 없으면 404) */
export async function checkEmbeddable(kind, ytId, fetchFn = fetch) {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(kind, ytId))}`;
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) return { ok: false };
  const json = await res.json().catch(() => ({}));
  return { ok: true, title: decodeEntities(json.title), author: decodeEntities(json.author_name) };
}

/** 어드민 추가 요청 검사 */
export function parseAddBody(body) {
  const kind = body?.kind;
  const ytId = String(body?.ytId ?? '');
  if (!KINDS.includes(kind)) return { ok: false, error: '재생목록 또는 영상만 추가할 수 있어요' };
  if (!YT_ID_RE.test(ytId)) return { ok: false, error: '유튜브 id 가 올바르지 않아요' };
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return {
    ok: true,
    value: {
      kind,
      ytId,
      title: text(body.title, 200),
      channelTitle: text(body.channelTitle, 200),
      thumbnail: https(body.thumbnail),
    },
  };
}

/**
 * 앱 상단 플레이어의 재생·일시정지 버튼과 유튜브 플레이어를 잇는 스크립트 (유튜브 IFrame API 와 같은 메시지, 외부 스크립트 없음).
 * - 받기: 앱(WebView)은 이 창에, 웹 앱은 부모 창에서 { type: 'mhz-yt', command: 'play' | 'pause' | 'seek', time? } — time 은 옮길 위치(초)
 * - 보내기: { type: 'mhz-yt', state, time, duration } — state 는 유튜브 값(1 재생, 2 일시정지, 3 버퍼링, 0 끝). 시간은 1초 단위
 */
const EMBED_SCRIPT = `
(function () {
  var YT = 'https://www.youtube.com';
  var frame = document.querySelector('iframe');
  var state = -1, time = 0, duration = 0, last = '', connected = false;
  function toPlayer(message) { frame.contentWindow.postMessage(JSON.stringify(message), YT); }
  function report() {
    var key = [state, time, duration].join();
    if (key === last) return;
    last = key;
    var out = { type: 'mhz-yt', state: state, time: time, duration: duration };
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(out));
    else if (window.parent !== window) window.parent.postMessage(out, '*');
  }
  window.addEventListener('message', function (e) {
    var data = e.data;
    if (e.source === frame.contentWindow) {
      if (e.origin !== YT) return;
      try { data = JSON.parse(data); } catch (err) { return; }
      if (!data) return;
      connected = true;
      var info = data.info;
      if (data.event === 'onStateChange' && typeof info === 'number') state = info;
      if (info && typeof info === 'object') {
        if (typeof info.playerState === 'number') state = info.playerState;
        if (typeof info.currentTime === 'number') time = Math.floor(info.currentTime);
        if (typeof info.duration === 'number') duration = Math.floor(info.duration);
      }
      report();
      return;
    }
    if (!data || data.type !== 'mhz-yt') return;
    if (data.command === 'play') toPlayer({ event: 'command', func: 'playVideo', args: [] });
    if (data.command === 'pause') toPlayer({ event: 'command', func: 'pauseVideo', args: [] });
    if (data.command === 'seek' && typeof data.time === 'number' && data.time >= 0) toPlayer({ event: 'command', func: 'seekTo', args: [data.time, true] });
  });
  var timer = setInterval(function () {
    if (connected) return clearInterval(timer);
    toPlayer({ event: 'listening', id: 1, channel: 'widget' });
  }, 250);
})();
`;

/** 이 페이지는 위 스크립트만 실행한다 */
export const EMBED_CSP = [
  "default-src 'none'",
  `script-src 'sha256-${createHash('sha256').update(EMBED_SCRIPT).digest('base64')}'`,
  "style-src 'unsafe-inline'",
  'frame-src https://www.youtube.com',
  "base-uri 'none'",
].join('; ');

/**
 * 앱 WebView 가 띄우는 재생 페이지. 공식 퍼가기 플레이어 하나만 화면에 꽉 차게 넣는다.
 * ytId 는 YT_ID_RE 로 검사한 값만 들어간다(HTML 에 그대로 넣으므로).
 */
export function embedPage({ kind, ytId }) {
  if (!KINDS.includes(kind) || !YT_ID_RE.test(ytId)) throw new Error('잘못된 유튜브 id');
  const common = 'playsinline=1&amp;autoplay=1&amp;rel=0&amp;modestbranding=1&amp;enablejsapi=1';
  const src =
    kind === 'playlist'
      ? `https://www.youtube.com/embed/videoseries?list=${ytId}&amp;${common}`
      : `https://www.youtube.com/embed/${ytId}?${common}`;
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<meta name="robots" content="noindex" />
<title>MHz</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; }
  iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; }
</style>
</head>
<body>
<iframe src="${src}" title="YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
<script>${EMBED_SCRIPT}</script>
</body>
</html>`;
}
