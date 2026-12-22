import { test } from 'node:test';
import assert from 'node:assert/strict';

import { adminCsp, hubOrigins } from '../src/admin/csp.js';

test('CSP 는 다른 사이트를 iframe 으로 넣지 않고, 허브에만 어드민을 넣게 한다', () => {
  const csp = adminCsp();
  assert.doesNotMatch(csp, /frame-src/);
  assert.match(csp, /frame-ancestors 'self' https:\/\/admin\.adpilot\.co\.kr(;|$)/);
  assert.match(csp, /default-src 'self'/);
});

test('허브 주소: https origin 만 남기고, 없으면 기본 허브', () => {
  assert.deepEqual(hubOrigins(undefined), ['https://admin.adpilot.co.kr']);
  assert.deepEqual(hubOrigins("http://evil.example 'none' javascript:x"), ['https://admin.adpilot.co.kr']);
  assert.deepEqual(hubOrigins('https://a.example/x, https://b.example https://a.example'), ['https://a.example', 'https://b.example']);
  assert.deepEqual(hubOrigins('http://localhost:4300'), ['http://localhost:4300']);
  assert.match(adminCsp(hubOrigins('https://a.example')), /frame-ancestors 'self' https:\/\/a\.example(;|$)/);
});
