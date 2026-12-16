import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import faqAdminRoutes from '../src/admin/faqs.js';
import faqRoutes from '../src/faqs.js';

// SQL 을 흉내 내는 메모리 DB (라우트가 보내는 쿼리 모양만 처리)
async function setup(t) {
  const rows = [];
  let nextId = 1;
  const app = Fastify();
  const sorted = () => [...rows].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  const find = (id) => rows.find((r) => r.id === Number(id));
  const query = async (sql, args = []) => {
    if (sql.startsWith('select id from faqs')) return rows.map((r) => ({ id: r.id }));
    if (sql.startsWith('select')) return sorted().filter((r) => !sql.includes('where is_published') || r.is_published);
    if (sql.startsWith('insert')) {
      const row = { id: nextId++, question: args[0], answer: args[1], sort_order: Math.max(0, ...rows.map((r) => r.sort_order)) + 10, is_published: true };
      rows.push(row); return [row];
    }
    if (sql.startsWith('update faqs as f')) { args[0].forEach((id, i) => { find(id).sort_order = (i + 1) * 10; }); return []; }
    if (sql.startsWith('update faqs set is_published')) { const r = find(args[1]); if (!r) return []; r.is_published = args[0]; return [r]; }
    if (sql.startsWith('update')) { const r = find(args[2]); if (!r) return []; Object.assign(r, { question: args[0], answer: args[1] }); return [r]; }
    if (sql.startsWith('delete')) { const i = rows.findIndex((r) => r.id === Number(args[0])); return i < 0 ? [] : rows.splice(i, 1); }
    throw new Error('예상 못 한 쿼리: ' + sql);
  };
  await app.register(faqAdminRoutes, { query });
  await app.register(faqRoutes, { query });
  t.after(() => app.close());
  return app;
}

const base = '/admin/api/faqs';

test('FAQ 추가는 맨 아래·수정·순서 변경·삭제', async (t) => {
  const app = await setup(t);
  let res = await app.inject({ method: 'POST', url: base, payload: { question: ' 첫 질문 ', answer: ' 답\n둘째 줄 ' } });
  assert.equal(res.statusCode, 201);
  const a = res.json(); assert.equal(a.question, '첫 질문'); assert.equal(a.answer, '답\n둘째 줄');
  const b = (await app.inject({ method: 'POST', url: base, payload: { question: '둘째', answer: '답' } })).json();
  assert.ok(b.sort_order > a.sort_order);
  assert.deepEqual((await app.inject('/faqs')).json().map((f) => f.id), [a.id, b.id]);

  res = await app.inject({ method: 'PUT', url: `${base}/order`, payload: { ids: [String(b.id), String(a.id)] } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual((await app.inject('/faqs')).json().map((f) => f.id), [b.id, a.id]);

  res = await app.inject({ method: 'PUT', url: `${base}/${a.id}`, payload: { question: '수정', answer: '수정 답' } });
  assert.equal(res.statusCode, 200); assert.equal(res.json().question, '수정');
  res = await app.inject({ method: 'DELETE', url: `${base}/${a.id}` }); assert.equal(res.statusCode, 200);
  res = await app.inject({ method: 'DELETE', url: `${base}/${a.id}` }); assert.equal(res.statusCode, 404);
  res = await app.inject({ method: 'PUT', url: `${base}/999`, payload: { question: 'q', answer: 'a' } }); assert.equal(res.statusCode, 404);
});

test('FAQ 순서는 전체 id 목록만 받는다', async (t) => {
  const app = await setup(t);
  const a = (await app.inject({ method: 'POST', url: base, payload: { question: 'a', answer: 'a' } })).json();
  const b = (await app.inject({ method: 'POST', url: base, payload: { question: 'b', answer: 'b' } })).json();
  for (const ids of [undefined, [], [String(a.id), String(a.id)], [a.id, b.id], ['abc']]) {
    const res = await app.inject({ method: 'PUT', url: `${base}/order`, payload: { ids } }); assert.equal(res.statusCode, 400);
  }
  for (const ids of [[String(a.id)], [String(a.id), String(b.id), '999']]) {
    const res = await app.inject({ method: 'PUT', url: `${base}/order`, payload: { ids } }); assert.equal(res.statusCode, 409);
  }
});

test('FAQ 빈 입력·길이·id 검사', async (t) => {
  const app = await setup(t);
  for (const payload of [null, {}, { question: ' ', answer: '답' }, { question: 'q'.repeat(201), answer: '답' }, { question: '질문', answer: ' ' }, { question: '질문', answer: 'a'.repeat(5001) }]) {
    const res = await app.inject({ method: 'POST', url: base, payload }); assert.equal(res.statusCode, 400);
  }
  for (const id of ['0', '-1', 'abc', '9007199254740992']) {
    const res = await app.inject({ method: 'DELETE', url: `${base}/${id}` }); assert.equal(res.statusCode, 400);
  }
});

test('게시 OFF 는 공개 목록에서 빠지고 수정해도 유지된다', async (t) => {
  const app = await setup(t);
  const f = (await app.inject({ method: 'POST', url: base, payload: { question: 'q', answer: 'a' } })).json();
  assert.equal(f.is_published, true);
  let res = await app.inject({ method: 'PATCH', url: `${base}/${f.id}/publication`, payload: { is_published: false } });
  assert.equal(res.statusCode, 200);
  const pub = await app.inject('/faqs');
  assert.deepEqual(pub.json(), []); assert.equal(pub.headers['cache-control'], 'no-store');
  assert.equal((await app.inject(base)).json().items.length, 1);
  res = await app.inject({ method: 'PUT', url: `${base}/${f.id}`, payload: { question: 'q2', answer: 'a2' } });
  assert.equal(res.json().is_published, false);
  for (const payload of [{}, { is_published: 'true' }]) {
    res = await app.inject({ method: 'PATCH', url: `${base}/${f.id}/publication`, payload }); assert.equal(res.statusCode, 400);
  }
  res = await app.inject({ method: 'PATCH', url: `${base}/999/publication`, payload: { is_published: true } }); assert.equal(res.statusCode, 404);
});

test('FAQ 관리 API 는 로그인 필요', async (t) => {
  const previousDb = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test';
  const { default: adminRoutes } = await import('../src/admin/routes.js');
  if (previousDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousDb;
  const prev = process.env.ADMIN_PASSWORD; process.env.ADMIN_PASSWORD = 'test-password-faqs';
  const app = Fastify();
  try { await app.register(adminRoutes); await app.ready(); }
  finally { if (prev === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prev; }
  t.after(() => app.close());
  for (const [method, url] of [['GET', base], ['POST', base], ['PUT', `${base}/order`], ['PUT', `${base}/1`], ['PATCH', `${base}/1/publication`], ['DELETE', `${base}/1`]]) {
    assert.equal((await app.inject({ method, url, payload: method === 'GET' ? undefined : {} })).statusCode, 401, `${method} ${url}`);
  }
});
