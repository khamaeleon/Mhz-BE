// 실행: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Fastify from 'fastify';

import musicAdminRoutes from '../src/admin/music.js';
import { INSTATION_IDS, legacySettings } from '../src/music/instation.js';
import { adminMusicList, filterHiddenLive } from '../src/music/channels.js';

const ROOMS = [
  { id: 'vv1vv2', station: '삼포가는길', title: '힐링', dj: 'A', listeners: 480, tags: ['트로트'], image: 'https://x/a.png', pls: 'p' },
  { id: 'viptrot', station: '우리들트로트', title: '소모임', dj: 'B', listeners: 130, tags: ['트로트'], image: null, pls: 'p' },
];

test('예전 앱용 설정: 꺼짐·삭제된 인스테이션은 숨기고 순서는 뮤직과 그 밖으로 나눈다', () => {
  const out = legacySettings([{ id: 'inlive-61540', category: 'music' }, { id: 'podcast-1', category: 'economy' }, { id: 'inlive-61545', category: 'asmr' }]);
  assert.equal(INSTATION_IDS.length, 17);
  assert.equal(out.hidden_instation.length, 15);
  assert.ok(out.hidden_instation.includes('inlive-61539') && !out.hidden_instation.includes('inlive-61540'));
  assert.deepEqual(out.order_music, ['inlive-61540']);
  assert.deepEqual(out.order_asmr, ['podcast-1', 'inlive-61545']);
});

test('숨긴 라이브 방송국은 앱 목록에서 뺀다', () => {
  assert.deepEqual(filterHiddenLive(ROOMS, new Set(['viptrot'])).map((r) => r.id), ['vv1vv2']);
  assert.equal(filterHiddenLive(ROOMS, new Set()).length, 2);
});

test('어드민 목록: 켜짐 여부, 지금 방송 안 하는 숨긴 방송국도 따로', () => {
  const hidden = [
    { kind: 'instation', ref_id: 'inlive-61540', label: null, image_url: null }, // 옮기기 전 기록 — 무시한다
    { kind: 'live', ref_id: 'viptrot', label: '우리들트로트', image_url: null },
    { kind: 'live', ref_id: 'gone', label: '끝난 방송국', image_url: 'https://x/g.png' },
  ];
  const out = adminMusicList({ rooms: ROOMS, hidden });
  assert.deepEqual(out.live.map((r) => [r.id, r.is_active]), [['vv1vv2', true], ['viptrot', false]]);
  assert.deepEqual(out.hiddenOffline, [{ id: 'gone', station: '끝난 방송국', image: 'https://x/g.png', is_active: false }]);
});

/* ---------- 어드민 API (가짜 DB) ---------- */

function fakeDb(rows = []) {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/^\s*select kind, ref_id, label, image_url from music_hidden/i.test(sql)) return rows;
    return [];
  };
  return { query, calls };
}

async function appWith(rows) {
  const db = fakeDb(rows);
  const app = Fastify();
  await app.register(musicAdminRoutes, { query: db.query, getLiveRooms: async () => ROOMS });
  return { app, db };
}

test('GET 목록', async () => {
  const { app } = await appWith([{ kind: 'live', ref_id: 'viptrot', label: '우리들트로트', image_url: null }]);
  const body = (await app.inject({ url: '/admin/api/music-channels' })).json();
  assert.equal(body.live.find((r) => r.id === 'viptrot').is_active, false);
});

test('라이브 목록을 못 받으면 빈 목록과 안내를 준다', async () => {
  const app = Fastify();
  await app.register(musicAdminRoutes, {
    query: fakeDb().query,
    getLiveRooms: async () => {
      throw new Error('down');
    },
  });
  const body = (await app.inject({ url: '/admin/api/music-channels' })).json();
  assert.deepEqual(body.live, []);
  assert.match(body.liveError, /라이브/);
});

test('끄기: 숨김 저장(라이브는 방송국 이름·이미지도), 켜기: 숨김 삭제', async () => {
  const { app, db } = await appWith([]);
  let res = await app.inject({ method: 'PUT', url: '/admin/api/music-channels/live/vv1vv2', payload: { is_active: false } });
  assert.equal(res.statusCode, 200);
  const ins = db.calls.find((c) => /insert into music_hidden/i.test(c.sql));
  assert.deepEqual(ins.params, ['live', 'vv1vv2', '삼포가는길', 'https://x/a.png']);

  res = await app.inject({ method: 'PUT', url: '/admin/api/music-channels/live/vv1vv2', payload: { is_active: true } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(db.calls.find((c) => /delete from music_hidden/i.test(c.sql)).params, ['live', 'vv1vv2']);
});

test('잘못된 요청은 400', async () => {
  const { app } = await appWith([]);
  const put = (url, payload) => app.inject({ method: 'PUT', url, payload });
  assert.equal((await put('/admin/api/music-channels/radio/kbs', { is_active: false })).statusCode, 400);
  assert.equal((await put('/admin/api/music-channels/instation/inlive-61539', { is_active: false })).statusCode, 400);
  assert.equal((await put('/admin/api/music-channels/live/evil.com', { is_active: false })).statusCode, 400);
  assert.equal((await put('/admin/api/music-channels/live/vv1vv2', { is_active: 'no' })).statusCode, 400);
});
