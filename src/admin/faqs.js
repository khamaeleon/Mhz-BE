// adminRoutes 안에서 등록하여 기존 세션 인증·Origin 검사를 적용한다.
//
// GET    /admin/api/faqs                       전체 FAQ(숨긴 것 포함, 앱과 같은 순서)
// POST   /admin/api/faqs {question, answer}    맨 아래에 추가(게시 ON)
// PUT    /admin/api/faqs/order {ids}           전체 순서 저장(모든 FAQ id, 중복 없이)
// PUT    /admin/api/faqs/:id {question, answer}
// PATCH  /admin/api/faqs/:id/publication {is_published}
// DELETE /admin/api/faqs/:id
export default async function faqAdminRoutes(app, { query }) {
  const fields = 'id, question, answer, sort_order, is_published';
  const validId = (id) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const parse = (body) => {
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    const answer = typeof body?.answer === 'string' ? body.answer.trim() : '';
    if (!question || question.length > 200) return { error: '질문은 1~200자로 입력해 주세요' };
    if (!answer || answer.length > 5000) return { error: '답변은 1~5,000자로 입력해 주세요' };
    return { values: [question, answer] };
  };
  const notFound = (reply) => reply.code(404).send({ error: '없는 FAQ예요' });

  app.get('/admin/api/faqs', async () => ({ items: await query(`select ${fields} from faqs order by sort_order, id`) }));
  app.post('/admin/api/faqs', async (req, reply) => {
    const { error, values } = parse(req.body);
    if (error) return reply.code(400).send({ error });
    const [item] = await query(
      `insert into faqs (question, answer, sort_order) values ($1, $2, (select coalesce(max(sort_order), 0) + 10 from faqs)) returning ${fields}`,
      values,
    );
    return reply.code(201).send(item);
  });
  app.put('/admin/api/faqs/order', async (req, reply) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || ids.some((id) => typeof id !== 'string' || !validId(id)) || new Set(ids).size !== ids.length)
      return reply.code(400).send({ error: '중복 없는 FAQ id 목록이 필요해요' });
    const known = new Set((await query('select id from faqs')).map((r) => String(r.id)));
    if (ids.length !== known.size || ids.some((id) => !known.has(id)))
      return reply.code(409).send({ error: 'FAQ 목록이 바뀌었어요. 새로고침 후 다시 정렬해 주세요' });
    // 순서 전체를 한 쿼리로 바꿔 일부만 저장되는 일을 막는다.
    await query('update faqs as f set sort_order = o.position::int * 10 from unnest($1::bigint[]) with ordinality as o(id, position) where f.id = o.id', [ids]);
    return { ok: true };
  });
  app.put('/admin/api/faqs/:id', async (req, reply) => {
    if (!validId(req.params.id)) return reply.code(400).send({ error: '잘못된 FAQ id' });
    const { error, values } = parse(req.body);
    if (error) return reply.code(400).send({ error });
    const [item] = await query(`update faqs set question = $1, answer = $2 where id = $3 returning ${fields}`, [...values, req.params.id]);
    return item ?? notFound(reply);
  });
  app.patch('/admin/api/faqs/:id/publication', async (req, reply) => {
    if (!validId(req.params.id)) return reply.code(400).send({ error: '잘못된 FAQ id' });
    if (typeof req.body?.is_published !== 'boolean') return reply.code(400).send({ error: '게시 여부가 올바르지 않아요' });
    const [item] = await query(`update faqs set is_published = $1 where id = $2 returning ${fields}`, [req.body.is_published, req.params.id]);
    return item ?? notFound(reply);
  });
  app.delete('/admin/api/faqs/:id', async (req, reply) => {
    if (!validId(req.params.id)) return reply.code(400).send({ error: '잘못된 FAQ id' });
    const rows = await query('delete from faqs where id = $1 returning id', [req.params.id]);
    return rows.length ? { ok: true } : notFound(reply);
  });
}
