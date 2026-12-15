import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import orderRoutes from '../src/admin/channel-order.js';
import { INSTATION } from '../src/music/instation.js';
import { sortByChannelOrder } from '../src/channel-order.js';

async function setup(t) {
  const writes = [], stored = new Map();
  const app = Fastify(); t.after(() => app.close());
  await app.register(orderRoutes, { query: async (sql, args = []) => {
    if (sql.startsWith('select id from channels')) return [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    if (sql.startsWith('select id from music_youtube')) return [{ id: 1 }, { id: 2 }];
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

test('뮤직·ASMR 순서 분리, 종료된 라이브 순서 유지, 잘못된 분류·채널 거부', async (t) => {
  const { app, writes, stored } = await setup(t);
  const music = INSTATION.filter((c) => c.category !== 'asmr').map((c) => c.id);
  const asmr = INSTATION.filter((c) => c.category === 'asmr').map((c) => c.id).reverse();
  stored.set('channel_order_music', ['inlive-live-offline']);
  let res = await app.inject({ method: 'PUT', url: '/admin/api/channel-order/music', payload: { ids: ['inlive-live-station1', ...music] } });
  assert.equal(res.statusCode, 200); assert.equal(stored.get('channel_order_music').at(-1), 'inlive-live-offline');
  res = await app.inject({ method: 'PUT', url: '/admin/api/channel-order/asmr', payload: { ids: asmr } }); assert.equal(res.statusCode, 200);
  assert.deepEqual((await app.inject('/admin/api/channel-order/asmr')).json().ids, asmr);
  assert.notDeepEqual(stored.get('channel_order_music'), asmr);
  for (const ids of [[asmr[0]], [...asmr, music[0]], [...asmr, 'inlive-live-anything']]) {
    res = await app.inject({ method: 'PUT', url: '/admin/api/channel-order/asmr', payload: { ids } }); assert.equal(res.statusCode, 400);
  }
  assert.equal((await app.inject('/admin/api/channel-order/unknown')).statusCode, 400);
  assert.equal(writes.length, 2);
});

test('공개 라이브 순서는 숨김·종료된 항목과 새 항목이 있어도 안정적으로 적용한다', () => {
  const rooms = [{ id: 'new1' }, { id: 'a' }, { id: 'b' }, { id: 'new2' }];
  assert.deepEqual(sortByChannelOrder(rooms, ['inlive-live-b', 'inlive-live-ended', 'inlive-live-a'], (r) => 'inlive-live-' + r.id).map((r) => r.id), ['b', 'a', 'new1', 'new2']);
  assert.deepEqual(rooms.map((r) => r.id), ['new1', 'a', 'b', 'new2']);
});
