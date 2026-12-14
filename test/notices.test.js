import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import noticeRoutes from '../src/admin/notices.js';


async function setup(t) {
  const rows = [];
  let nextId = 1;
  const app = Fastify();
  const query = async (sql, args = []) => {
    if (sql.startsWith('select')) return [...rows].sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || b.id - a.id);
    if (sql.startsWith('insert')) {
      const row = { id: nextId++, title: args[0], body: args[1], is_pinned: args[2], published_at: '2026-12-14T00:00:00Z' };
      rows.push(row); return [row];
    }
    const index = rows.findIndex((r) => r.id === Number(args[sql.startsWith('update') ? 3 : 0]));
    if (index < 0) return [];
    if (sql.startsWith('delete')) return rows.splice(index, 1);
    Object.assign(rows[index], { title: args[0], body: args[1], is_pinned: args[2] }); return [rows[index]];
  };
  await app.register(noticeRoutes, { query });
  t.after(() => app.close());
  return app;
}

test('공지 작성·중요 우선 목록·수정·삭제 및 없는 항목 처리', async (t) => {
  const app = await setup(t);
  const base = '/admin/api/notices';
  let res = await app.inject({ method: 'POST', url: base, payload: { title: ' 첫 공지 ', body: ' 내용\n둘째 줄 ', is_pinned: false } });
  assert.equal(res.statusCode, 201);
  const first = res.json(); assert.equal(first.title, '첫 공지'); assert.equal(first.body, '내용\n둘째 줄');
  await app.inject({ method: 'POST', url: base, payload: { title: '중요', body: '안내', is_pinned: true } });
  assert.equal((await app.inject(base)).json().items[0].title, '중요');
  res = await app.inject({ method: 'PUT', url: `${base}/${first.id}`, payload: { title: '수정', body: '<script>plain text</script>', is_pinned: true } });
  assert.equal(res.statusCode, 200); assert.equal(res.json().published_at, first.published_at);
  res = await app.inject({ method: 'DELETE', url: `${base}/${first.id}` }); assert.equal(res.statusCode, 200);
  res = await app.inject({ method: 'DELETE', url: `${base}/${first.id}` }); assert.equal(res.statusCode, 404);
  res = await app.inject({ method: 'PUT', url: `${base}/999`, payload: { title: '제목', body: '본문', is_pinned: false } }); assert.equal(res.statusCode, 404);
});

test('공지 빈 입력·길이·중요 여부·id 검사', async (t) => {
  const app = await setup(t);
  for (const payload of [null, {}, { title: ' ', body: '본문', is_pinned: false }, { title: 'a'.repeat(201), body: '본문', is_pinned: false }, { title: '제목', body: 'a'.repeat(20001), is_pinned: false }, { title: '제목', body: ' ', is_pinned: false }, { title: '제목', body: '본문', is_pinned: 'true' }]) {
    const res = await app.inject({ method: 'POST', url: '/admin/api/notices', payload }); assert.equal(res.statusCode, 400);
  }
  for (const id of ['0', '-1', 'abc', '9007199254740992']) {
    const res = await app.inject({ method: 'DELETE', url: '/admin/api/notices/' + id }); assert.equal(res.statusCode, 400);
  }
});

test('공지 관리 API는 기존 로그인·Origin 보호 적용', async (t) => {
  // 인증 경로는 DB를 호출하지 않는다. 실제 DB에 연결되지 않는 테스트용 주소만 사용한다.
  const previousDb = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test';
  const { default: adminRoutes } = await import('../src/admin/routes.js');
  if (previousDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousDb;
  const prev = process.env.ADMIN_PASSWORD; process.env.ADMIN_PASSWORD = 'test-password-notices';
  const app = Fastify();
  try { await app.register(adminRoutes); await app.ready(); }
  finally { if (prev === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prev; }
  t.after(() => app.close());
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    const res = await app.inject({ method, url: '/admin/api/notices' + (['PUT', 'DELETE'].includes(method) ? '/1' : '') }); assert.equal(res.statusCode, 401);
  }
  const login = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { password: 'test-password-notices' } });
  assert.equal(login.statusCode, 200);
  const cookie = login.headers['set-cookie'].split(';')[0];
  const res = await app.inject({ method: 'POST', url: '/admin/api/notices', headers: { cookie, origin: 'https://other.example' }, payload: { title: '제목', body: '본문', is_pinned: false } }); assert.equal(res.statusCode, 403);
});
