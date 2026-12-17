import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';

import designRoutes from '../src/design/routes.js';

// 스플래시 시안 공개 페이지(/design/splash): 로그인 없이 보이고, 같은 주소 iframe 에만 넣을 수 있고, 검색에는 안 나온다
test('스플래시 시안 공개 페이지·내려받기', async (t) => {
  const app = Fastify();
  await app.register(designRoutes);
  t.after(() => app.close());

  let res = await app.inject('/design/splash');
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(res.headers['content-security-policy'], /default-src 'none'/);
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'self'/);
  assert.match(res.headers['x-robots-tag'], /noindex/);
  assert.match(res.body, /1\. 밤하늘 \+ 주파수 튜닝/);
  assert.doesNotMatch(res.body, /<h2>2\./); // 2번 시안 칸은 없다
  assert.equal(res.headers['content-disposition'], undefined);

  res = await app.inject('/design/splash?download=1');
  assert.match(res.headers['content-disposition'], /attachment; filename="mhz-splash-options-1-3-4.html"/);
});

test('어드민 페이지 CSP 는 같은 서버(스플래시 시안) iframe 을 허용하고, 예전 로그인 경로는 없다', async (t) => {
  const previousDb = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test';
  const { default: adminRoutes } = await import('../src/admin/routes.js');
  if (previousDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousDb;
  const prev = process.env.ADMIN_PASSWORD; process.env.ADMIN_PASSWORD = 'test-password-splash';
  const app = Fastify();
  try { await app.register(adminRoutes); await app.ready(); }
  finally { if (prev === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prev; }
  t.after(() => app.close());

  assert.match((await app.inject('/admin')).headers['content-security-policy'], /frame-src 'self' /);
  assert.equal((await app.inject('/admin/logo.png')).headers['x-frame-options'], 'DENY');
  assert.equal((await app.inject('/admin/splash-options')).statusCode, 404);
});
