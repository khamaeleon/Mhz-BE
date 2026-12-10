// 실행: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createLiveCache, mapLiveRoom, mergeLivePages } from '../src/music/inlive.js';

const ROOM = {
  f_bsid: 'vv1vv2',
  f_bsname: '삼포가는길',
  f_roomtitle: '당신의 힐링파트너 &amp; 우정향기',
  f_listener_count: '484',
  f_chat_count: '93',
  f_hashtag1: '트로트',
  f_hashtag2: '😙 수다',
  f_hashtag3: null,
  f_allow: '2',
  f_bstype: 'bs',
  f_cjnick: '🐬우정향기🐬',
  f_roombg_path2: 'https://cdn.inlive.co.kr/rooms/a.png',
  f_cjimg: 'https://cdn.inlive.co.kr/myprofile/b.gif',
};

test('방 하나를 앱용 형태로 바꾼다', () => {
  assert.deepEqual(mapLiveRoom(ROOM), {
    id: 'vv1vv2',
    station: '삼포가는길',
    title: '당신의 힐링파트너 & 우정향기',
    dj: '🐬우정향기🐬',
    listeners: 484,
    tags: ['트로트', '😙 수다'],
    image: 'https://cdn.inlive.co.kr/rooms/a.png',
    pls: 'http://vv1vv2.inlive.co.kr/live/listen.pls',
  });
});

test('채팅 인원이 더 많으면 그 수를 청취자로 (사이트와 같은 규칙)', () => {
  assert.equal(mapLiveRoom({ ...ROOM, f_listener_count: '5', f_chat_count: '12' }).listeners, 12);
});

test('방 이미지가 없으면 DJ 이미지, https 가 아니면 null', () => {
  assert.equal(mapLiveRoom({ ...ROOM, f_roombg_path2: null }).image, 'https://cdn.inlive.co.kr/myprofile/b.gif');
  assert.equal(mapLiveRoom({ ...ROOM, f_roombg_path2: null, f_cjimg: 'http://x/y.png' }).image, null);
});

test('비공개(4)·회원 전용(3) 방과 이상한 방송국 id 는 뺀다', () => {
  assert.equal(mapLiveRoom({ ...ROOM, f_allow: '4' }), null);
  assert.equal(mapLiveRoom({ ...ROOM, f_allow: '3' }), null);
  assert.equal(mapLiveRoom({ ...ROOM, f_allow: '1' })?.id, 'vv1vv2');
  assert.equal(mapLiveRoom({ ...ROOM, f_bsid: 'evil.com/x' }), null);
  assert.equal(mapLiveRoom({ ...ROOM, f_bsid: '' }), null);
});

test('여러 페이지를 순서대로 합치고 같은 방송국은 한 번만', () => {
  const pages = [
    { result: [ROOM, { ...ROOM, f_bsid: 'viptrot' }] },
    { result: [{ ...ROOM, f_bsid: 'viptrot' }, { ...ROOM, f_bsid: 'lock', f_allow: '4' }, { ...ROOM, f_bsid: 'rlfqjt' }] },
    { result: null },
  ];
  assert.deepEqual(
    mergeLivePages(pages).map((r) => r.id),
    ['vv1vv2', 'viptrot', 'rlfqjt'],
  );
});

test('캐시: 유효 시간 안에는 다시 받지 않고, 동시에 물어도 한 번만 받는다', async () => {
  let calls = 0;
  let now = 0;
  const cache = createLiveCache(async () => (++calls, [{ id: 'a' }]), { ttlMs: 60_000, now: () => now });
  const [a, b] = await Promise.all([cache.get(), cache.get()]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);
  now = 59_000;
  await cache.get();
  assert.equal(calls, 1);
  now = 61_000;
  await cache.get();
  assert.equal(calls, 2);
});

test('캐시: 받기 실패하면 지난 목록을 그대로 쓰고, 처음부터 실패면 오류', async () => {
  let fail = false;
  let now = 0;
  const cache = createLiveCache(
    async () => {
      if (fail) throw new Error('down');
      return [{ id: 'a' }];
    },
    { ttlMs: 1000, now: () => now },
  );
  await cache.get();
  fail = true;
  now = 5000;
  assert.deepEqual(await cache.get(), [{ id: 'a' }]);

  const empty = createLiveCache(async () => {
    throw new Error('down');
  });
  await assert.rejects(empty.get());
});
