import { readChannelOrder } from '../channel-order.js';

export default async function channelOrderRoutes(app, { query }) {
  // music 은 인라이브 라이브 방송국 순서(app_config), 나머지는 각 테이블의 sort_order
  const TABLES = { radio: 'channels', podcast: 'podcast_channels', youtube: 'music_youtube' };
  const groups = [...Object.keys(TABLES), 'music'];
  app.get('/admin/api/channel-order/:group', async (req, reply) => {
    if (!groups.includes(req.params.group)) return reply.code(400).send({ error: '잘못된 채널 분류' });
    const { group } = req.params;
    const table = TABLES[group];
    if (table) {
      return { ids: (await query(`select id from ${table} order by sort_order, id`)).map((row) => String(row.id)) };
    }
    return { ids: await readChannelOrder(query, group) };
  });
  app.put('/admin/api/channel-order/:group', async (req, reply) => {
    const { group } = req.params;
    if (!groups.includes(group)) return reply.code(400).send({ error: '잘못된 채널 분류' });
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || ids.some((id) => typeof id !== 'string' || id.length > 100) || new Set(ids).size !== ids.length)
      return reply.code(400).send({ error: '중복 없는 채널 ID 목록이 필요해요' });
    const table = TABLES[group];
    if (table) {
      const current = await query(`select id from ${table}`);
      const known = new Set(current.map((c) => String(c.id)));
      if (ids.length !== known.size || ids.some((id) => !known.has(id)))
        return reply.code(409).send({ error: '채널 목록이 변경됐어요. 새로고침 후 다시 정렬해 주세요' });
      // 순서 전체를 한 쿼리로 변경하여 일부만 저장되는 것을 방지한다.
      await query(`update ${table} as c set sort_order = o.position::int * 10 from unnest($1::text[]) with ordinality as o(id, position) where c.id::text = o.id`, [ids]);
    } else {
      if (ids.some((id) => !/^inlive-live-[a-z0-9]{2,40}$/i.test(id)))
        return reply.code(400).send({ error: '라이브 방송국 ID 목록이 필요해요' });
      const previous = await readChannelOrder(query, group);
      const merged = [...ids, ...previous.filter((id) => !ids.includes(id))];
      await query(`insert into app_config (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value`, [`channel_order_${group}`, JSON.stringify(merged)]);
    }
    return { ok: true };
  });
}
