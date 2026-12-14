import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractM3u8 } from '../src/stream.js';

test('MBC 응답 본문에서 m3u8 주소를 꺼낸다', () => {
  assert.equal(
    extractM3u8('https://minisw.imbc.com/dsfm/_definst_/sfm.stream/playlist.m3u8?_lsu_sa_=abc&amp;x=1'),
    'https://minisw.imbc.com/dsfm/_definst_/sfm.stream/playlist.m3u8?_lsu_sa_=abc&x=1',
  );
  assert.equal(extractM3u8('<html>error</html>'), null);
});
