// 인라이브(inlive.co.kr) 회원 라이브 방송 목록 — 앱 뮤직 탭 '라이브'
//
// ⚠️ 제휴 전 개발용. 앱 출시 전에 인라이브와 제휴(help_inlive@ilv.co.kr)하고, 공식 API 를 받으면 fetchLiveRooms 만 바꾼다.
//
// 사이트의 '라이브 방송 전체'(https://www.inlive.co.kr/toplive) 페이지가 쓰는 방식 그대로 받는다:
//   1) GET /toplive → 손님 세션 쿠키 + <meta name="csrf-token">
//   2) POST /ajaxGetTopLiveList (page_no=1..pagecnt, 쪽당 24개) — 응답 {result:[방], pagecnt}
// 방의 f_allow: 1·2 = 누구나, 3 = 회원 전용(로그인 필요), 4 = 비공개(비밀번호) → 1·2 만 쓴다.
// 오디오 주소는 앱이 재생할 때 http://<방송국 id>.inlive.co.kr/live/listen.pls 에서 받는다(공개, 서버 점검 뒤 바뀔 수 있어서).

const ORIGIN = 'https://www.inlive.co.kr';
const UA = 'Mozilla/5.0 (compatible; MHz/1.0)';
const TIMEOUT_MS = 8000;
/** 사이트가 쪽을 이보다 많이 준다고 해도 여기까지만 (보통 10쪽 안팎) */
const MAX_PAGES = 20;
const BSID_RE = /^[a-z0-9]{2,40}$/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s) {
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

/** 사이트 응답의 방 하나 → 앱용. 들을 수 없는 방(회원 전용·비공개)이나 id 가 이상하면 null */
export function mapLiveRoom(raw) {
  if (!raw || !['1', '2'].includes(String(raw.f_allow))) return null;
  const id = String(raw.f_bsid ?? '');
  if (!BSID_RE.test(id)) return null;
  const listeners = Math.max(Number(raw.f_listener_count) || 0, Number(raw.f_chat_count) || 0);
  return {
    id,
    station: decode(raw.f_bsname) || id,
    title: decode(raw.f_roomtitle),
    dj: decode(raw.f_cjnick),
    listeners,
    tags: [raw.f_hashtag1, raw.f_hashtag2].map(decode).filter(Boolean),
    image: https(raw.f_roombg_path2) ?? https(raw.f_cjimg),
    pls: `http://${id}.inlive.co.kr/live/listen.pls`,
  };
}

/** 쪽 응답들을 순서대로 합친다(같은 방송국은 처음 것만) */
export function mergeLivePages(pages) {
  const seen = new Set();
  const out = [];
  for (const page of pages) {
    for (const raw of page?.result ?? []) {
      const room = mapLiveRoom(raw);
      if (!room || seen.has(room.id)) continue;
      seen.add(room.id);
      out.push(room);
    }
  }
  return out;
}

async function request(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`inlive ${new URL(url).pathname} HTTP ${res.status}`);
  return res;
}

/** 인라이브 사이트에서 지금 방송 중인 공개 방 전체를 받는다 */
export async function fetchLiveRooms() {
  const page = await request(`${ORIGIN}/toplive`, { headers: { 'user-agent': UA } });
  const cookie = (page.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const token = (await page.text()).match(/name="csrf-token" content="([^"]+)"/)?.[1];
  if (!token) throw new Error('inlive csrf-token 을 찾지 못했어요');

  const getPage = async (n) =>
    (
      await request(`${ORIGIN}/ajaxGetTopLiveList`, {
        method: 'POST',
        headers: {
          'user-agent': UA,
          cookie,
          'x-csrf-token': token,
          'x-requested-with': 'XMLHttpRequest',
          'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
          referer: `${ORIGIN}/toplive`,
        },
        body: new URLSearchParams({ page_no: String(n), hashtag: '', searchval: '' }),
      })
    ).json();

  const first = await getPage(1);
  const count = Math.min(Number(first.pagecnt) || 1, MAX_PAGES);
  const pages = [first];
  // 사이트에 부담을 주지 않게 한 쪽씩 차례로
  for (let n = 2; n <= count; n++) pages.push(await getPage(n));
  return mergeLivePages(pages);
}

/**
 * 목록 캐시. 유효 시간 안에는 다시 받지 않고, 동시에 여러 요청이 와도 한 번만 받는다.
 * 받다가 실패하면 지난 목록을 그대로 쓴다(처음부터 실패면 오류).
 */
export function createLiveCache(load, { ttlMs = 60_000, now = Date.now } = {}) {
  let value = null;
  let at = -Infinity;
  let pending = null;
  return {
    async get() {
      if (value && now() - at < ttlMs) return value;
      if (!pending) {
        pending = load()
          .then((rooms) => {
            value = rooms;
            at = now();
            return rooms;
          })
          .catch((err) => {
            if (value) return value;
            throw err;
          })
          .finally(() => {
            pending = null;
          });
      }
      return pending;
    },
  };
}
