import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';

// 어드민 '가이드 > 스플래시 시안' 페이지: 로그인해야 보이고, 같은 주소 iframe 에만 넣을 수 있다
test('스플래시 시안 페이지는 로그인 필요·같은 주소 iframe 허용·내려받기', async (t) => {
  const previousDb = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test';
  const { default: adminRoutes } = await import('../src/admin/routes.js');
  if (previousDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousDb;
  const prev = process.env.ADMIN_PASSWORD; process.env.ADMIN_PASSWORD = 'test-password-splash';
  const app = Fastify();
  try { await app.register(adminRoutes); await app.ready(); }
  finally { if (prev === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prev; }
  t.after(() => app.close());

  assert.equal((await app.inject('/admin/splash-options')).statusCode, 401);

  const login = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { password: 'test-password-splash' } });
  const cookie = login.headers['set-cookie'].split(';')[0];
  let res = await app.inject({ url: '/admin/splash-options', headers: { cookie } });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'self'/);
  assert.match(res.body, /1\. 밤하늘 \+ 주파수 튜닝/);
  assert.doesNotMatch(res.body, /<h2>2\./); // 2번 시안 칸은 없다
  assert.equal(res.headers['content-disposition'], undefined);

  res = await app.inject({ url: '/admin/splash-options?download=1', headers: { cookie } });
  assert.match(res.headers['content-disposition'], /attachment; filename="mhz-splash-options-1-3-4.html"/);

  // 다른 어드민 응답은 그대로 iframe 금지, 어드민 페이지 CSP 는 자기 주소 iframe 허용
  assert.equal((await app.inject('/admin/logo.png')).headers['x-frame-options'], 'DENY');
  assert.match((await app.inject('/admin')).headers['content-security-policy'], /frame-src 'self' /);
});
