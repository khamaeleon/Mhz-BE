/** 앱 공개 공지 목록: 게시 중인 공지만 중요 우선·최신순으로 제공한다. */
export default async function noticeRoutes(app, { query }) {
  app.get('/notices', async (_req, reply) => {
    const rows = await query('select id, title, body, is_pinned, published_at from notices where is_published order by is_pinned desc, published_at desc, id desc');
    reply.header('cache-control', 'no-store');
    return rows;
  });
}
