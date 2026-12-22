// 어드민 '채널 관리 > 팟캐스트 채널 / 채널 추가' API (adminRoutes 안에서 등록 — 로그인·Origin 검사 훅이 그대로 적용된다)
//
// GET    /admin/api/podcasts               전체 채널(꺼진 채널 포함) + 카테고리
// POST   /admin/api/podcasts/inspect {url} 주소 형식 판별(저장하지 않음)
// POST   /admin/api/podcasts               추가 {url, name, category, cover_url?, description?}
// PUT    /admin/api/podcasts/:id           보낸 항목만 수정 {is_active?, category?, name?, url?, cover_url?, description?}
// DELETE /admin/api/podcasts/:id
// 순서는 PUT /admin/api/channel-order/podcast (src/admin/channel-order.js)

import { CATEGORY_IDS, inspectSource, PODCAST_CATEGORIES, SourceError } from '../music/podcasts.js';

/** 보낸 항목만 검사한다 → { value } 또는 { error } */
export function parsePodcastBody(body, { create = false } = {}) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: '형식이 올바르지 않아요' };
  const value = {};
  const has = (key) => create || body[key] !== undefined;
  const text = (key) => (typeof body[key] === 'string' ? body[key].trim() : '');
  if (has('name')) {
    value.name = text('name');
    if (!value.name || value.name.length > 100) return { error: '채널 이름은 1~100자로 넣어 주세요' };
    value.short_name = [...value.name].slice(0, 8).join('').trim();
  }
  if (has('category')) {
    if (!CATEGORY_IDS.has(body.category)) return { error: '카테고리를 골라 주세요' };
    value.category = body.category;
  }
  if (has('url')) {
    value.url = text('url');
    if (!value.url) return { error: '채널 주소를 넣어 주세요' };
  }
  if (has('cover_url')) {
    value.cover_url = text('cover_url') || null;
    if (value.cover_url && (!URL.canParse(value.cover_url) || !value.cover_url.startsWith('https://') || value.cover_url.length > 1000))
      return { error: '이미지는 https 주소로 넣어 주세요' };
  }
  if (has('description')) {
    value.description = text('description') || null;
    if (value.description && value.description.length > 500) return { error: '설명은 500자까지 넣을 수 있어요' };
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { error: 'is_active 가 올바르지 않아요' };
    value.is_active = body.is_active;
  }
  return Object.keys(value).length ? { value } : { error: '바꿀 값이 없어요' };
}

const sourceColumns = (s) => ({
  url: s.url,
  source_type: s.type,
  episode_title: s.episode?.title ?? null,
  episode_url: s.episode?.url ?? null,
  episode_at: s.episode?.at ?? null,
  checked_at: new Date().toISOString(),
});

export default async function podcastAdminRoutes(app, { query, inspect = inspectSource }) {
  /** 등록 문제(주소 오류·중복)는 안내 문구로, 나머지는 서버 오류로 */
  const guard = (handler) => async (req, reply) => {
    try {
      return await handler(req, reply);
    } catch (err) {
      if (err instanceof SourceError) return reply.code(400).send({ error: err.message });
      if (err?.code === '23505') return reply.code(409).send({ error: '이미 등록된 주소예요' });
      throw err;
    }
  };

  app.get('/admin/api/podcasts', async () => ({
    categories: PODCAST_CATEGORIES,
    channels: await query('select * from podcast_channels order by sort_order, id'),
  }));

  app.post('/admin/api/podcasts/inspect', guard(async (req) => inspect(req.body?.url)));

  app.post('/admin/api/podcasts', guard(async (req, reply) => {
    const { error, value } = parsePodcastBody(req.body, { create: true });
    if (error) return reply.code(400).send({ error });
    const row = { ...value, ...sourceColumns(await inspect(value.url)) };
    const keys = Object.keys(row);
    const [channel] = await query(
      `insert into podcast_channels (${keys.join(', ')}, sort_order)
       values (${keys.map((_, i) => `$${i + 1}`).join(', ')}, coalesce((select max(sort_order) from podcast_channels), 0) + 10)
       returning *`,
      Object.values(row),
    );
    req.log.info({ id: channel.id, type: channel.source_type }, '어드민 팟캐스트 채널 추가');
    return reply.code(201).send({ ok: true, channel });
  }));

  app.put('/admin/api/podcasts/:id', guard(async (req, reply) => {
    const { error, value } = parsePodcastBody(req.body);
    if (error) return reply.code(400).send({ error });
    const [current] = await query('select * from podcast_channels where id = $1', [req.params.id]);
    if (!current) return reply.code(404).send({ error: '없는 채널이에요' });
    if (value.name === current.name) delete value.short_name; // 이름을 그대로 두면 짧은 이름도 유지
    if (value.url === current.url) delete value.url;
    const row = { ...value, ...(value.url ? sourceColumns(await inspect(value.url)) : null) };
    const keys = Object.keys(row);
    const [channel] = await query(
      `update podcast_channels set ${[...keys.map((k, i) => `${k} = $${i + 2}`), 'updated_at = now()'].join(', ')} where id = $1 returning *`,
      [current.id, ...Object.values(row)],
    );
    if (!channel) return reply.code(404).send({ error: '없는 채널이에요' });
    req.log.info({ id: current.id, keys }, '어드민 팟캐스트 채널 수정');
    return { ok: true, channel };
  }));

  app.delete('/admin/api/podcasts/:id', async (req, reply) => {
    const rows = await query('delete from podcast_channels where id = $1 returning id', [req.params.id]);
    if (!rows[0]) return reply.code(404).send({ error: '없는 채널이에요' });
    req.log.info({ id: rows[0].id }, '어드민 팟캐스트 채널 삭제');
    return { ok: true };
  });
}
