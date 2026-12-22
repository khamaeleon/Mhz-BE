import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import adChannelRoutes from '../src/admin/ad-channels.js';

const PODCASTS = [
  { id: 'inlive-61539', name: 'POP', category: 'music', is_active: false },
  { id: 'inlive-61545', name: '빗소리', category: 'asmr', is_active: false },
  { id: 'podcast-1', name: '경제', category: 'economy', is_active: true },
];

test('광고 지면 목록: 인스테이션·라이브·유튜브 식별자 및 비활성·기존 지면 보존', async (t) => {
  const app = Fastify(); t.after(() => app.close());
  await app.register(adChannelRoutes, {
    query: async (sql, values) => sql.includes('app_config') ? [{ value: { preroll: { channels: values[0] === 'music_audio_ads' ? { 'inlive-live-ended': 'slot' } : { 'youtube-playlist-removedList': 'slot' } } } }]
      : sql.includes('music_hidden') ? [{ ref_id: 'station1' }]
      : sql.includes('podcast_channels') ? PODCASTS
      : [{ kind: 'video', yt_id: 'abcdefghijk', title: '영상 제목', is_active: false }],
    getLiveRooms: async () => [{ id: 'station1', station: '라이브 방송국' }],
  });
  let res = await app.inject('/admin/api/ad-channels/music');
  const { channels } = res.json();
  assert.equal(channels.length, 3);
  assert.equal(channels.find((c) => c.id === 'inlive-61539').is_active, false);
  assert.equal(channels.find((c) => c.id === 'inlive-live-station1').is_active, false);
  assert.equal(channels.find((c) => c.id === 'inlive-live-ended').is_active, false);
  res = await app.inject('/admin/api/ad-channels/youtube');
  assert.equal(res.json().channels[0].id, 'youtube-video-abcdefghijk');
  assert.equal(res.json().channels[1].id, 'youtube-playlist-removedList');
  assert.equal((await app.inject('/admin/api/ad-channels/unknown')).statusCode, 400);
});

test('라이브 원본 장애 시에도 고정 채널과 저장 지면을 설정할 수 있다', async (t) => {
  const app = Fastify(); t.after(() => app.close());
  await app.register(adChannelRoutes, { query: async (sql) => sql.includes('podcast_channels') ? PODCASTS : [], getLiveRooms: async () => { throw new Error('offline'); } });
  const res = await app.inject('/admin/api/ad-channels/music');
  assert.equal(res.statusCode, 200); assert.equal(res.json().channels.length, 1); assert.ok(res.json().warning);
});


test('팟캐스트 광고는 뮤직 외 카테고리만 표시하고 라이브 원본 조회 없이 설정한다', async (t) => {
  const app = Fastify(); t.after(() => app.close());
  await app.register(adChannelRoutes, {
    query: async (sql) => sql.includes('podcast_channels') ? PODCASTS : [],
    getLiveRooms: async () => { throw new Error('팟캐스트에서는 호출하면 안 됨'); },
  });
  const res = await app.inject('/admin/api/ad-channels/asmr');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().channels.length, 2);
  assert.equal(res.json().warning, null);
  assert.equal(res.json().channels.find((c) => c.id === 'inlive-61545').is_active, false);
  assert.equal(res.json().channels.some((c) => c.id === 'inlive-61539'), false);
});
