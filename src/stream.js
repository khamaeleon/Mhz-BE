// 웹(브라우저)용 스트림 주소 조회.
// 앱(iOS·Android)은 방송사에서 직접 받는다. 브라우저는 CORS 때문에 직접 못 받는 곳만 서버가 대신 받아 준다.
// 2026-12-14 확인: 방송사 주소 조회 API 와 스트림(m3u8) 중 CORS 를 허용하지 않는 건 MBC 주소 조회 API 하나뿐이다.
// 오디오 스트림 자체는 여전히 서버를 거치지 않는다(주소만 돌려준다).

const TIMEOUT_MS = 8000;

/** 앱 channels.ts 의 MBC 채널(표준FM·FM4U·올댓뮤직) */
export const MBC_CHANNELS = ['sfm', 'mfm', 'chm'];

const M3U8_RE = /https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/;

/** MBC 응답 본문에서 m3u8 주소를 꺼낸다 (앱 src/api/stream.ts 의 extractM3u8 과 같음) */
export function extractM3u8(text) {
  const m = text.match(M3U8_RE);
  return m ? m[0].replace(/&amp;/g, '&') : null;
}

export async function resolveMbc(channel) {
  const res = await fetch(`https://sminiplay.imbc.com/aacplay.ashx?agent=webapp&channel=${channel}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`MBC HTTP ${res.status}`);
  const url = extractM3u8(await res.text());
  if (!url) throw new Error('MBC 응답에 m3u8 주소가 없음');
  return url;
}

export default async function streamRoutes(app) {
  // 주소는 만료되므로 캐시하지 않는다
  app.get('/stream/mbc/:channel', async (req, reply) => {
    const { channel } = req.params;
    if (!MBC_CHANNELS.includes(channel)) return reply.code(400).send({ error: '잘못된 채널' });
    reply.header('cache-control', 'no-store');
    try {
      return { url: await resolveMbc(channel) };
    } catch (err) {
      req.log.warn({ err, channel }, 'MBC 스트림 주소를 받지 못했어요');
      return reply.code(502).send({ error: 'MBC 서버에서 주소를 받지 못했어요' });
    }
  });
}
