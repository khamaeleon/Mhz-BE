// 잠금화면·알림 미디어 플레이어용 정사각형 아트워크
//
// GET /artwork?src=<프로그램 이미지 주소>
//
// 프로그램 이미지는 16:9 인데, 갤럭시(One UI) 알림 플레이어·iOS 잠금화면은 아트워크를 정사각형으로 잘라 키워서
// 글자 일부만 크게 보였다. 정사각형 캔버스 가운데에 원본을 통째로(가로 꽉, 세로 가운데) 넣고, 남는 위아래는
// 같은 이미지를 흐리고 어둡게 깔아 채운다. 원본은 캔버스 높이의 42% 정도라, 넓은 플레이어 카드(가운데 띠만 보임)에서도
// 거의 다 보인다.
//
// 아무 주소나 받아오는 통로가 되지 않게 DB(programs.thumbnail_url)에 있는 주소만 받는다(https).
// 결과는 메모리에 잠깐 캐시하고 응답 캐시는 하루.

import sharp from 'sharp';

import { queryOne } from './db.js';

const SIZE = 600;
/** 원본을 캔버스 폭의 몇 %로 넣을지 (16:9 이면 높이는 약 42%) */
const INNER_W = Math.round(SIZE * 0.75);
const CACHE_MAX = 200;
const CACHE_MS = 6 * 3600_000;
const FETCH_TIMEOUT_MS = 6000;
const MAX_BYTES = 5 * 1024 * 1024;

const cache = new Map(); // src → { at, buf }

function remember(src, buf) {
  cache.delete(src);
  cache.set(src, { at: Date.now(), buf });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

async function fetchImage(src) {
  const res = await fetch(src, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) throw new Error('too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('too large');
  return buf;
}

export async function makeSquareArtwork(input) {
  const background = await sharp(input)
    .resize(SIZE, SIZE, { fit: 'cover' })
    .blur(24)
    .modulate({ brightness: 0.45 })
    .toBuffer();
  const inner = await sharp(input).resize({ width: INNER_W, height: SIZE, fit: 'inside' }).toBuffer();
  const meta = await sharp(inner).metadata();
  return sharp(background)
    .composite([
      {
        input: inner,
        left: Math.round((SIZE - (meta.width ?? INNER_W)) / 2),
        top: Math.round((SIZE - (meta.height ?? 0)) / 2),
      },
    ])
    .jpeg({ quality: 82 })
    .toBuffer();
}

export default async function artworkRoutes(app) {
  app.get('/artwork', async (req, reply) => {
    const src = String(req.query.src ?? '');
    if (!src.startsWith('https://') || src.length > 1000) return reply.code(400).send({ error: '잘못된 이미지 주소' });

    const hit = cache.get(src);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      return reply.type('image/jpeg').header('cache-control', 'public, max-age=86400').send(hit.buf);
    }

    const known = await queryOne('select 1 as ok from programs where thumbnail_url = $1 limit 1', [src]);
    if (!known) return reply.code(404).send({ error: '알 수 없는 이미지' });

    try {
      const buf = await makeSquareArtwork(await fetchImage(src));
      remember(src, buf);
      return reply.type('image/jpeg').header('cache-control', 'public, max-age=86400').send(buf);
    } catch (e) {
      req.log.warn({ src, err: String(e) }, '아트워크 만들기 실패');
      return reply.code(502).send({ error: '이미지를 가져오지 못했어요' });
    }
  });
}
