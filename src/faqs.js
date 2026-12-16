/** 앱 공개 FAQ 목록: 게시 중인 FAQ만 어드민에서 정한 순서대로 제공한다. */
export default async function faqRoutes(app, { query }) {
  app.get('/faqs', async (_req, reply) => {
    const rows = await query('select id, question, answer, sort_order from faqs where is_published order by sort_order, id');
    // 어드민에서 고친 내용이 바로 보이도록 공지사항처럼 캐시하지 않는다(앱은 자체 10분 캐시).
    reply.header('cache-control', 'no-store');
    return rows;
  });
}
