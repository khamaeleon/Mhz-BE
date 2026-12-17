import { test } from 'node:test';
import assert from 'node:assert/strict';

import { adminCsp, hubOrigins, webAppOrigin } from '../src/admin/preview.js';

test('웹 앱 주소: 없거나 http(s) 가 아니면 기본 주소', () => {
  assert.equal(webAppOrigin(undefined), 'https://mhz.adpilot.co.kr');
  assert.equal(webAppOrigin(''), 'https://mhz.adpilot.co.kr');
  assert.equal(webAppOrigin('javascript:alert(1)'), 'https://mhz.adpilot.co.kr');
  assert.equal(webAppOrigin('not a url'), 'https://mhz.adpilot.co.kr');
  assert.equal(webAppOrigin('http://localhost:8765/x?y=1'), 'http://localhost:8765');
  assert.equal(webAppOrigin(' https://mhz.adpilot.co.kr/ '), 'https://mhz.adpilot.co.kr');
});

test('CSP 는 웹 앱만 iframe 으로 허용하고 나머지는 그대로', () => {
  const csp = adminCsp('https://mhz.adpilot.co.kr');
  assert.match(csp, /frame-src 'self' https:\/\/mhz\.adpilot\.co\.kr(;|$)/);
  assert.match(csp, /frame-ancestors 'self' https:\/\/admin\.adpilot\.co\.kr(;|$)/);
  assert.match(csp, /default-src 'self'/);
});

test('허브 주소: https origin 만 남기고, 없으면 기본 허브', () => {
  assert.deepEqual(hubOrigins(undefined), ['https://admin.adpilot.co.kr']);
  assert.deepEqual(hubOrigins("http://evil.example 'none' javascript:x"), ['https://admin.adpilot.co.kr']);
  assert.deepEqual(hubOrigins('https://a.example/x, https://b.example https://a.example'), ['https://a.example', 'https://b.example']);
  assert.deepEqual(hubOrigins('http://localhost:4300'), ['http://localhost:4300']);
  assert.match(adminCsp('https://mhz.adpilot.co.kr', hubOrigins('https://a.example')), /frame-ancestors 'self' https:\/\/a\.example(;|$)/);
});
