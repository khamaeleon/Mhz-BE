// 유튜브 음악 — 어드민에서 검색해 고른 재생목록·영상을 앱 뮤직 '유튜브'에 보여 준다.
//
// 재생은 유튜브 공식 퍼가기 플레이어로만 한다(YouTube API 정책: 오디오만 떼어 쓰기·백그라운드 재생 금지,
// 플레이어를 가리거나 숨기지 않기). 앱은 이 서버의 /music/youtube/embed 페이지를 WebView 로 띄운다 —
// 퍼가기 플레이어는 어느 사이트(Referer)에서 띄웠는지 알아야 해서, 빈 Referer 인 WebView 대신 우리 도메인 페이지에 넣는다.
//
// 검색은 YouTube Data API v3 search.list (요청 1번에 100 유닛, 기본 하루 10,000 유닛 → 하루 약 100번).
// 키는 .env 의 YOUTUBE_API_KEY.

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
 * 앱 WebView 가 띄우는 재생 페이지. 공식 퍼가기 플레이어 하나만 화면에 꽉 차게 넣는다.
 * ytId 는 YT_ID_RE 로 검사한 값만 들어간다(HTML 에 그대로 넣으므로).
 */
export function embedPage({ kind, ytId }) {
  if (!KINDS.includes(kind) || !YT_ID_RE.test(ytId)) throw new Error('잘못된 유튜브 id');
  const common = 'playsinline=1&amp;autoplay=1&amp;rel=0&amp;modestbranding=1';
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
</body>
</html>`;
}
