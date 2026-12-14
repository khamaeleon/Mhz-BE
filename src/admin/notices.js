// adminRoutes 안에서 등록하여 기존 세션 인증·Origin 검사를 적용한다.
export default async function noticeAdminRoutes(app, { query }) {
  const fields = 'id, title, body, is_pinned, is_published, published_at';
  const validId = (id) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const parse = (body) => {
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const text = typeof body?.body === 'string' ? body.body.trim() : '';
    if (!title || title.length > 200) return { error: '제목은 1~200자로 입력해 주세요' };
    if (!text || text.length > 20000) return { error: '본문은 1~20,000자로 입력해 주세요' };
    if (typeof body.is_pinned !== 'boolean') return { error: '중요 공지 여부가 올바르지 않아요' };
    return { values: [title, text, body.is_pinned] };
  };
  app.get('/admin/api/notices', async () => ({ items: await query(`select ${fields} from notices order by is_pinned desc, published_at desc, id desc`) }));
  app.post('/admin/api/notices', async (req, reply) => {
    const { error, values } = parse(req.body);
    if (error) return reply.code(400).send({ error });
    const [item] = await query(`insert into notices (title, body, is_pinned) values ($1, $2, $3) returning ${fields}`, values);
    return reply.code(201).send(item);
  });
  app.put('/admin/api/notices/:id', async (req, reply) => {
    if (!validId(req.params.id)) return reply.code(400).send({ error: '잘못된 공지사항 id' });
    const { error, values } = parse(req.body);
    if (error) return reply.code(400).send({ error });
    const [item] = await query(`update notices set title = $1, body = $2, is_pinned = $3 where id = $4 returning ${fields}`, [...values, req.params.id]);
    return item ?? reply.code(404).send({ error: '없는 공지사항이에요' });
  });
  app.patch('/admin/api/notices/:id/publication', async (req, reply) => {
    if (!validId(req.params.id)) return reply.code(400).send({ error: '잘못된 공지사항 id' });
    if (typeof req.body?.is_published !== 'boolean') return reply.code(400).send({ error: '게시 여부가 올바르지 않아요' });
    const [item] = await query(`update notices set is_published = $1 where id = $2 returning ${fields}`, [req.body.is_published, req.params.id]);
    return item ?? reply.code(404).send({ error: '없는 공지사항이에요' });
  });
  app.delete('/admin/api/notices/:id', async (req, reply) => {
    if (!validId(req.params.id)) return reply.code(400).send({ error: '잘못된 공지사항 id' });
    const rows = await query('delete from notices where id = $1 returning id', [req.params.id]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: '없는 공지사항이에요' });
  });
}
