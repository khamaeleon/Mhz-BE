// 유튜브 채널 대표 이미지: Gemini 로 만들기(어드민) + 앱에 내려주기
//
// GET /music/youtube/image/:id   어드민에서 바꾼 이미지(JPEG). 주소의 ?v= 는 바꿀 때마다 달라져 앱 캐시를 새로 받게 한다
//
// 키는 .env 의 GEMINI_API_KEY (유료 — 이미지 모델은 무료 사용량이 없다). 만든 이미지에는 SynthID 워터마크가 들어간다.
// API 문서: https://ai.google.dev/gemini-api/docs/image-generation

import sharp from 'sharp';

import { googleErrorReason } from './youtube.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const MODEL = 'gemini-nano-banana-3';
/** 앞단 ALB·nginx 가 60초에 끊기 전에 우리가 먼저 안내한다 */
const TIMEOUT_MS = 55_000;

/** 앱 카드·플레이어 크기(16:9)로 맞춘 JPEG. 이미지가 아니면 오류를 던진다 */
export const toCover = (input) => sharp(input).rotate().resize(1280, 720, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer();

/** 설명(prompt)으로 이미지를 만들어 JPEG Buffer 로 */
export async function generateCover({ prompt, apiKey, fetchFn = fetch }) {
  const res = await fetchFn(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, 'api-revision': '2026-05-20' },
    body: JSON.stringify({
      model: MODEL,
      input: [{ type: 'text', text: prompt }],
      response_format: { type: 'image', aspect_ratio: '16:9', image_size: '1K' },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = googleErrorReason(json);
    const message = json?.error?.message || `Gemini HTTP ${res.status}`;
    throw new Error(reason ? `${message} (${reason})` : message);
  }
  const image = (json.steps ?? [])
    .filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content ?? [])
    .find((c) => c.type === 'image' && c.data);
  if (!image) throw new Error('이미지가 만들어지지 않았어요. 설명을 바꿔서 다시 시도해 주세요');
  return toCover(Buffer.from(image.data, 'base64'));
}

export default async function youtubeImageRoutes(app, { query }) {
  app.get('/music/youtube/image/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return reply.code(400).send({ error: '잘못된 id' });
    const [row] = await query('select jpeg from music_youtube_image where youtube_id = $1', [id]);
    if (!row) return reply.code(404).send({ error: '없는 이미지예요' });
    return reply.type('image/jpeg').header('cache-control', 'public, max-age=86400').send(row.jpeg);
  });
}
