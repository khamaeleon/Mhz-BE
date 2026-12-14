import { test } from 'node:test';
import assert from 'node:assert/strict';

import { adminCsp, webAppOrigin } from '../src/admin/preview.js';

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
  assert.match(csp, /frame-src https:\/\/mhz\.adpilot\.co\.kr(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /default-src 'self'/);
});
