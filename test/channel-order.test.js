import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import orderRoutes from '../src/admin/channel-order.js';
import { sortByChannelOrder } from '../src/channel-order.js';

async function setup(t) {
  const writes = [], stored = new Map();
  const app = Fastify(); t.after(() => app.close());
  await app.register(orderRoutes, { query: async (sql, args = []) => {
    if (sql.startsWith('select id from channels')) return [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    if (sql.startsWith('select id from music_youtube')) return [{ id: 1 }, { id: 2 }];
    if (sql.startsWith('select id from podcast_channels')) return [{ id: 'inlive-61539' }, { id: 'podcast-1' }];
    if (sql.startsWith('select value')) return stored.has(args[0]) ? [{ value: stored.get(args[0]) }] : [];
    writes.push({ sql, args });
    if (sql.startsWith('insert')) stored.set(args[0], JSON.parse(args[1]));
    return [];
  } });
  return { app, writes, stored };
}

test('라디오·유튜브 정렬은 전체 목록을 한 쿼리로 저장하며 중복·오래된 목록을 거부한다', async (t) => {
  const { app, writes } = await setup(t);
  let res = await app.inject({ method: 'PUT', url: '/admin/api/channel-order/radio', payload: { ids: ['c', 'a', 'b'] } });
  assert.equal(res.statusCode, 200); assert.equal(writes.length, 1); assert.deepEqual(writes[0].args, [['c', 'a', 'b']]);
  assert.match(writes[0].sql, /unnest/);
  res = await app.inject({ method: 'PUT', url: '/admin/api/channel-order/youtube', payload: { ids: ['2', '1'] } }); assert.equal(res.statusCode, 200);
  for (const [ids, code] of [[['a', 'a'], 400], [['a'], 409], [['a', 'b', 'unknown'], 409], [[1, 2], 400], [[], 400]]) {
    res = await app.inject({ method: 'PUT', url: '/admin/api/channel-order/radio', payload: { ids } }); assert.equal(res.statusCode, code);
  }
  assert.equal(writes.length, 2);
});

test('팟캐스트 순서는 테이블에, 라이브 순서는 종료된 방송국을 유지하며 따로 저장한다', async (t) => {
  const { app, writes, stored } = await setup(t);
  const put = (group, ids) => app.inject({ method: 'PUT', url: '/admin/api/channel-order/' + group, payload: { ids } });
  assert.equal((await put('podcast', ['podcast-1', 'inlive-61539'])).statusCode, 200);
  assert.match(writes[0].sql, /update podcast_channels/);
  assert.equal((await put('podcast', ['podcast-1'])).statusCode, 409);
  stored.set('channel_order_music', ['inlive-61539', 'inlive-live-offline']);
  assert.equal((await put('music', ['inlive-live-station1'])).statusCode, 200);
  assert.deepEqual(stored.get('channel_order_music'), ['inlive-live-station1', 'inlive-61539', 'inlive-live-offline']);
  assert.equal((await put('music', ['inlive-61539'])).statusCode, 400);
  for (const group of ['asmr', 'unknown', 'constructor']) assert.equal((await app.inject('/admin/api/channel-order/' + group)).statusCode, 400);
});

test('공개 라이브 순서는 숨김·종료된 항목과 새 항목이 있어도 안정적으로 적용한다', () => {
  const rooms = [{ id: 'new1' }, { id: 'a' }, { id: 'b' }, { id: 'new2' }];
  assert.deepEqual(sortByChannelOrder(rooms, ['inlive-live-b', 'inlive-live-ended', 'inlive-live-a'], (r) => 'inlive-live-' + r.id).map((r) => r.id), ['b', 'a', 'new1', 'new2']);
  assert.deepEqual(rooms.map((r) => r.id), ['new1', 'a', 'b', 'new2']);
});
