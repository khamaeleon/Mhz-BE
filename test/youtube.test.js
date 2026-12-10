// 실행: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Fastify from 'fastify';

import youtubeAdminRoutes from '../src/admin/youtube.js';
import { checkEmbeddable, embedPage, mapSearchItems, parseAddBody, searchYoutube } from '../src/music/youtube.js';

const SEARCH_JSON = {
  nextPageToken: 'CBQQAA',
  items: [
    {
      id: { kind: 'youtube#playlist', playlistId: 'PLabc_123-xyz' },
      snippet: {
        title: 'AI 감성 플레이리스트 &amp; 잔잔한 &#39;밤&#39;',
        channelTitle: 'AI Music Lab',
        publishedAt: '2026-11-01T00:00:00Z',
        thumbnails: { default: { url: 'https://i.ytimg.com/d.jpg' }, high: { url: 'https://i.ytimg.com/h.jpg' } },
      },
    },
    {
      id: { kind: 'youtube#video', videoId: 'JJx_WQXOeK0' },
      snippet: { title: '꿈꾸던 어른이 되었나요?', channelTitle: 'MEOMURU - Topic', thumbnails: { medium: { url: 'https://i.ytimg.com/m.jpg' } } },
    },
    { id: { kind: 'youtube#channel', channelId: 'UC1' }, snippet: { title: '채널은 뺀다' } },
    { id: { kind: 'youtube#video', videoId: 'bad id!' }, snippet: { title: '이상한 id' } },
  ],
};

test('검색 결과를 관리용 형태로 (재생목록·영상만, HTML 엔티티 풀기, 가장 큰 썸네일)', () => {
  assert.deepEqual(mapSearchItems(SEARCH_JSON), [
    {
      kind: 'playlist',
      ytId: 'PLabc_123-xyz',
      title: "AI 감성 플레이리스트 & 잔잔한 '밤'",
      channelTitle: 'AI Music Lab',
      thumbnail: 'https://i.ytimg.com/h.jpg',
      publishedAt: '2026-11-01T00:00:00Z',
    },
    {
      kind: 'video',
      ytId: 'JJx_WQXOeK0',
      title: '꿈꾸던 어른이 되었나요?',
      channelTitle: 'MEOMURU - Topic',
      thumbnail: 'https://i.ytimg.com/m.jpg',
      publishedAt: null,
    },
  ]);
  assert.deepEqual(mapSearchItems({}), []);
});

test('검색 요청: 영상은 퍼가기 가능한 것만, 한국 기준, 키는 쿼리로', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(new URL(url));
    return new Response(JSON.stringify(SEARCH_JSON), { status: 200 });
  };
  const out = await searchYoutube({ q: 'AI 음악', type: 'video', apiKey: 'KEY', fetchFn });
  const u = calls[0];
  assert.equal(u.origin + u.pathname, 'https://www.googleapis.com/youtube/v3/search');
  assert.equal(u.searchParams.get('q'), 'AI 음악');
  assert.equal(u.searchParams.get('type'), 'video');
  assert.equal(u.searchParams.get('videoEmbeddable'), 'true');
  assert.equal(u.searchParams.get('regionCode'), 'KR');
  assert.equal(u.searchParams.get('key'), 'KEY');
  assert.equal(out.nextPageToken, 'CBQQAA');
  assert.equal(out.items.length, 2);

  calls.length = 0;
  await searchYoutube({ q: 'x', type: 'playlist', apiKey: 'KEY', pageToken: 'P2', fetchFn });
  assert.equal(calls[0].searchParams.get('videoEmbeddable'), null);
  assert.equal(calls[0].searchParams.get('pageToken'), 'P2');
});

test('검색 오류에 Google 이유 코드를 붙인다', async () => {
  const fetchFn = async () =>
    new Response(
      JSON.stringify({
        error: {
          code: 403,
          message: 'Permission denied on the service.',
          status: 'PERMISSION_DENIED',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_SERVICE_BLOCKED' }],
        },
      }),
      { status: 403 },
    );
  await assert.rejects(
    searchYoutube({ q: 'x', type: 'video', apiKey: 'K', fetchFn }),
    /Permission denied on the service\. \(API_KEY_SERVICE_BLOCKED\)/,
  );
});

test('검색 오류는 유튜브가 준 이유를 담는다', async () => {
  const fetchFn = async () =>
    new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 403 });
  await assert.rejects(searchYoutube({ q: 'x', type: 'video', apiKey: 'K', fetchFn }), /quota exceeded/);
});

test('퍼가기 가능 여부: oEmbed 200 이면 제목·채널, 401·404 면 불가', async () => {
  const ok = await checkEmbeddable('playlist', 'PLabc', async (url) => {
    assert.match(url, /oembed\?format=json&url=https%3A%2F%2Fwww\.youtube\.com%2Fplaylist%3Flist%3DPLabc/);
    return new Response(JSON.stringify({ title: 'Top songs', author_name: 'A' }), { status: 200 });
  });
  assert.deepEqual(ok, { ok: true, title: 'Top songs', author: 'A' });
  const no = await checkEmbeddable('video', 'abcdefg', async () => new Response('Unauthorized', { status: 401 }));
  assert.deepEqual(no, { ok: false });
});

test('추가 요청 검사', () => {
  assert.deepEqual(parseAddBody({ kind: 'video', ytId: 'JJx_WQXOeK0', title: ' 제목 ', channelTitle: 'C', thumbnail: 'https://i.ytimg.com/a.jpg' }), {
    ok: true,
    value: { kind: 'video', ytId: 'JJx_WQXOeK0', title: '제목', channelTitle: 'C', thumbnail: 'https://i.ytimg.com/a.jpg' },
  });
  assert.equal(parseAddBody({ kind: 'channel', ytId: 'JJx_WQXOeK0' }).ok, false);
  assert.equal(parseAddBody({ kind: 'video', ytId: '<script>' }).ok, false);
  // 썸네일은 https 만
  assert.equal(parseAddBody({ kind: 'video', ytId: 'JJx_WQXOeK0', thumbnail: 'javascript:x' }).value.thumbnail, null);
});

test('앱용 재생 페이지: 공식 퍼가기 주소, id 는 그대로 넣지 않고 검사된 값만', () => {
  const html = embedPage({ kind: 'playlist', ytId: 'OLAK5uy_l-Np00xmlTiWUIntSy3Lz8OE69PtXGwgc' });
  assert.match(html, /src="https:\/\/www\.youtube\.com\/embed\/videoseries\?list=OLAK5uy_l-Np00xmlTiWUIntSy3Lz8OE69PtXGwgc&amp;/);
  assert.match(html, /playsinline=1/);
  assert.match(embedPage({ kind: 'video', ytId: 'JJx_WQXOeK0' }), /src="https:\/\/www\.youtube\.com\/embed\/JJx_WQXOeK0\?/);
  assert.throws(() => embedPage({ kind: 'video', ytId: '"><script>' }));
});

/* ---------- 어드민 라우트 (가짜 DB·가짜 fetch) ---------- */

function fakeDb(rows = []) {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/^\s*select kind, yt_id from music_youtube/i.test(sql)) return rows.map((r) => ({ kind: r.kind, yt_id: r.yt_id }));
    if (/^\s*select \* from music_youtube/i.test(sql)) return rows;
    if (/^\s*insert into music_youtube/i.test(sql)) return [{ id: 7, kind: params[0], yt_id: params[1], title: params[2] }];
    if (/^\s*update music_youtube/i.test(sql)) return params[0] === 404 ? [] : [{ id: params[0] }];
    if (/^\s*delete from music_youtube/i.test(sql)) return params[0] === 404 ? [] : [{ id: params[0] }];
    return [];
  };
  return { query, calls };
}

async function appWith({ rows, apiKey = 'KEY', fetchFn } = {}) {
  const db = fakeDb(rows);
  const app = Fastify();
  await app.register(youtubeAdminRoutes, { query: db.query, apiKey, fetchFn });
  return { app, db };
}

test('검색: 키가 없으면 503, 검색어가 없으면 400, 이미 등록한 것은 표시', async () => {
  let { app } = await appWith({ apiKey: '' });
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?q=ai&type=video' })).statusCode, 503);

  ({ app } = await appWith({
    rows: [{ kind: 'video', yt_id: 'JJx_WQXOeK0' }],
    fetchFn: async () => new Response(JSON.stringify(SEARCH_JSON), { status: 200 }),
  }));
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?q=&type=video' })).statusCode, 400);
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?q=ai&type=channel' })).statusCode, 400);
  const res = await app.inject({ url: '/admin/api/youtube/search?q=ai&type=video' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.deepEqual(body.items.map((i) => [i.ytId, i.registered]), [
    ['PLabc_123-xyz', false],
    ['JJx_WQXOeK0', true],
  ]);
  assert.equal(body.nextPageToken, 'CBQQAA');
});

test('추가: 퍼가기 불가면 400, 되면 저장(제목은 검색 결과 값 우선, 없으면 oEmbed)', async () => {
  let { app, db } = await appWith({ fetchFn: async () => new Response('no', { status: 401 }) });
  let res = await app.inject({ method: 'POST', url: '/admin/api/youtube', payload: { kind: 'video', ytId: 'JJx_WQXOeK0' } });
  assert.equal(res.statusCode, 400);
  assert.equal(db.calls.filter((c) => /insert/i.test(c.sql)).length, 0);

  ({ app, db } = await appWith({
    fetchFn: async () => new Response(JSON.stringify({ title: '공식 제목', author_name: 'MEOMURU - Topic' }), { status: 200 }),
  }));
  res = await app.inject({
    method: 'POST',
    url: '/admin/api/youtube',
    payload: { kind: 'video', ytId: 'JJx_WQXOeK0', title: '검색 제목', thumbnail: 'https://i.ytimg.com/a.jpg' },
  });
  assert.equal(res.statusCode, 200);
  const insert = db.calls.find((c) => /insert/i.test(c.sql));
  assert.deepEqual(insert.params.slice(0, 4), ['video', 'JJx_WQXOeK0', '검색 제목', 'MEOMURU - Topic']);

  db.calls.length = 0;
  await app.inject({ method: 'POST', url: '/admin/api/youtube', payload: { kind: 'video', ytId: 'JJx_WQXOeK0' } });
  assert.equal(db.calls.find((c) => /insert/i.test(c.sql)).params[2], '공식 제목');
});

test('수정·삭제: 없는 id 는 404, 잘못된 값은 400', async () => {
  const { app } = await appWith();
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/youtube/3', payload: { is_active: 'yes' } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/youtube/3', payload: {} })).statusCode, 400);
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/youtube/3', payload: { is_active: false } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/youtube/3', payload: { sort_order: 20 } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/youtube/404', payload: { is_active: true } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: '/admin/api/youtube/3' })).statusCode, 200);
  assert.equal((await app.inject({ method: 'DELETE', url: '/admin/api/youtube/404' })).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: '/admin/api/youtube/abc' })).statusCode, 400);
});
