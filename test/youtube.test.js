// 실행: npm test
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Fastify from 'fastify';
import sharp from 'sharp';

import youtubeAdminRoutes from '../src/admin/youtube.js';
import {
  checkEmbeddable,
  EMBED_CSP,
  embedPage,
  mapSearchItems,
  parseAddBody,
  parseHandle,
  parseYoutubeUrl,
  searchByHandle,
  searchYoutube,
} from '../src/music/youtube.js';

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

test('앱용 재생 페이지: 앱 버튼으로 조작할 수 있고, CSP 는 그 스크립트만 허용', () => {
  const html = embedPage({ kind: 'video', ytId: 'JJx_WQXOeK0' });
  assert.match(html, /enablejsapi=1/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  assert.ok(EMBED_CSP.includes(`script-src 'sha256-${hash}'`));
  new Function(script); // 문법 오류가 없는지
});

/* ---------- 어드민 라우트 (가짜 DB·가짜 fetch) ---------- */

function fakeDb(rows = []) {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/^\s*select kind, yt_id from music_youtube/i.test(sql)) return rows.map((r) => ({ kind: r.kind, yt_id: r.yt_id }));
    if (/^\s*select \*[\s\S]* from music_youtube order/i.test(sql)) return rows;
    if (/^\s*insert into music_youtube/i.test(sql)) return [{ id: 7, kind: params[0], yt_id: params[1], title: params[2] }];
    if (/^\s*(with [\s\S]*)?update music_youtube/i.test(sql)) return params[0] === 404 ? [] : [{ id: params[0] }];
    if (/^\s*delete from music_youtube/i.test(sql)) return params[0] === 404 ? [] : [{ id: params[0] }];
    return [];
  };
  return { query, calls };
}

async function appWith({ rows, apiKey = 'KEY', geminiKey, fetchFn } = {}) {
  const db = fakeDb(rows);
  const app = Fastify();
  await app.register(youtubeAdminRoutes, { query: db.query, apiKey, geminiKey, fetchFn });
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

test('핸들 해석: @name · name · 채널 주소, 주소가 아니거나 짧으면 null', () => {
  assert.equal(parseHandle('@AIMusicLab'), 'AIMusicLab');
  assert.equal(parseHandle('ai.music_lab-1'), 'ai.music_lab-1');
  assert.equal(parseHandle('https://www.youtube.com/@AIMusicLab/playlists'), 'AIMusicLab');
  assert.equal(parseHandle('@%ED%95%9C%EA%B8%80%EC%B1%84%EB%84%90'), '한글채널');
  assert.equal(parseHandle('https://example.com/@x'), null);
  assert.equal(parseHandle('@a'), null);
  assert.equal(parseHandle('has space'), null);
});

test('주소 해석: 영상·쇼츠·youtu.be·뮤직·재생목록·맨 id, 믹스(RD)는 영상으로, 다른 사이트는 null', () => {
  assert.deepEqual(parseYoutubeUrl('https://www.youtube.com/watch?v=JJx_WQXOeK0'), { kind: 'video', ytId: 'JJx_WQXOeK0' });
  assert.deepEqual(parseYoutubeUrl('youtu.be/JJx_WQXOeK0?si=abc'), { kind: 'video', ytId: 'JJx_WQXOeK0' });
  assert.deepEqual(parseYoutubeUrl('https://youtube.com/shorts/JJx_WQXOeK0'), { kind: 'video', ytId: 'JJx_WQXOeK0' });
  assert.deepEqual(parseYoutubeUrl('https://music.youtube.com/watch?v=JJx_WQXOeK0&list=OLAK5uy_abcdefghijklmnop'), {
    kind: 'playlist',
    ytId: 'OLAK5uy_abcdefghijklmnop',
  });
  assert.deepEqual(parseYoutubeUrl('https://www.youtube.com/watch?v=JJx_WQXOeK0&list=RDJJx_WQXOeK0'), { kind: 'video', ytId: 'JJx_WQXOeK0' });
  assert.deepEqual(parseYoutubeUrl('https://www.youtube.com/playlist?list=PLabc_123-xyz0'), { kind: 'playlist', ytId: 'PLabc_123-xyz0' });
  assert.deepEqual(parseYoutubeUrl('JJx_WQXOeK0'), { kind: 'video', ytId: 'JJx_WQXOeK0' });
  assert.equal(parseYoutubeUrl('https://vimeo.com/123'), null);
  assert.equal(parseYoutubeUrl('AI 음악'), null);
});

function fakeGoogle(routes) {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(String(url));
    const path = new URL(url).pathname.split('/').pop();
    return new Response(JSON.stringify(routes[path] ?? {}), { status: 200 });
  };
  return { fetchFn, urls };
}

const CHANNEL = { items: [{ id: 'UC123', snippet: { title: 'AI &amp; Lab', customUrl: '@ailab' }, contentDetails: { relatedPlaylists: { uploads: 'UU123' } } }] };

test('핸들 검색 — 재생목록: forHandle 로 채널을 찾고 채널의 재생목록(곡 수 포함), search.list 는 안 씀', async () => {
  const { fetchFn, urls } = fakeGoogle({
    channels: CHANNEL,
    playlists: {
      nextPageToken: 'NEXT',
      items: [{ id: 'PLaaa111bbb', snippet: { title: 'AI 발라드', channelTitle: 'AI Lab', thumbnails: { high: { url: 'https://i.ytimg.com/a.jpg' } } }, contentDetails: { itemCount: 12 } }],
    },
  });
  const r = await searchByHandle({ handle: 'ailab', type: 'playlist', apiKey: 'K', fetchFn });
  assert.deepEqual(r.channel, { id: 'UC123', title: 'AI & Lab', handle: '@ailab' });
  assert.deepEqual(r.items.map((i) => [i.kind, i.ytId, i.itemCount]), [['playlist', 'PLaaa111bbb', 12]]);
  assert.equal(r.nextPageToken, 'NEXT');
  assert.match(urls[0], /forHandle=%40ailab/);
  assert.match(urls[1], /channelId=UC123/);
  assert.ok(!urls.some((u) => u.includes('/search?')));
});

test('핸들 검색 — 영상: 올린 영상 목록에서 퍼가기 되는 공개 영상만', async () => {
  const { fetchFn, urls } = fakeGoogle({
    channels: CHANNEL,
    playlistItems: { items: [{ contentDetails: { videoId: 'aaaaaaaaaaa' } }, { contentDetails: { videoId: 'bbbbbbbbbbb' } }, { contentDetails: { videoId: 'ccccccccccc' } }] },
    videos: {
      items: [
        { id: 'aaaaaaaaaaa', snippet: { title: 'A' }, status: { embeddable: true, privacyStatus: 'public' } },
        { id: 'bbbbbbbbbbb', snippet: { title: 'B' }, status: { embeddable: false, privacyStatus: 'public' } },
        { id: 'ccccccccccc', snippet: { title: 'C' }, status: { embeddable: true, privacyStatus: 'private' } },
      ],
    },
  });
  const r = await searchByHandle({ handle: 'ailab', type: 'video', apiKey: 'K', fetchFn });
  assert.deepEqual(r.items.map((i) => i.ytId), ['aaaaaaaaaaa']);
  assert.match(urls[1], /playlistId=UU123/);
});

test('검색 API: 방식별 동작 — 없는 핸들 404, 잘못된 주소 400, 주소는 바로 찾기', async () => {
  const empty = fakeGoogle({ channels: { items: [] } });
  let { app } = await appWith({ fetchFn: empty.fetchFn });
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?mode=handle&q=@nobody&type=playlist' })).statusCode, 404);
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?mode=handle&q=' + encodeURIComponent('a b') + '&type=playlist' })).statusCode, 400);
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?mode=url&q=hello&type=video' })).statusCode, 400);
  assert.equal((await app.inject({ url: '/admin/api/youtube/search?mode=zzz&q=x&type=video' })).statusCode, 400);

  const g = fakeGoogle({ videos: { items: [{ id: 'JJx_WQXOeK0', snippet: { title: 'T' }, status: { embeddable: true, privacyStatus: 'public' } }] } });
  ({ app } = await appWith({ rows: [{ kind: 'video', yt_id: 'JJx_WQXOeK0' }], fetchFn: g.fetchFn }));
  const res = await app.inject({ url: '/admin/api/youtube/search?mode=url&type=playlist&q=' + encodeURIComponent('https://youtu.be/JJx_WQXOeK0') });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().items.map((i) => [i.kind, i.ytId, i.registered]), [['video', 'JJx_WQXOeK0', true]]);
});

/* ---------- 제목·이미지 수정 (AI 이미지) ---------- */

const jpegOf = (width, height) => sharp({ create: { width, height, channels: 3, background: '#336699' } }).jpeg().toBuffer();

test('제목 수정: 앞뒤 공백을 빼고 저장, 비었거나 200자를 넘으면 400', async () => {
  const { app, db } = await appWith();
  const put = (title) => app.inject({ method: 'PUT', url: '/admin/api/youtube/3', payload: { title } });
  assert.equal((await put('  새 제목 ')).statusCode, 200);
  assert.equal(db.calls.at(-1).params[3], '새 제목');
  for (const bad of ['  ', 'a'.repeat(201), 5, null]) assert.equal((await put(bad)).statusCode, 400);
});

test('AI 이미지 만들기: 16:9 로 요청하고 1280×720 JPEG 로 돌려준다. 저장은 하지 않는다', async () => {
  const data = (await jpegOf(400, 300)).toString('base64');
  let sent;
  const fetchFn = async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'image', data }] }] }));
  };
  const { app, db } = await appWith({ geminiKey: 'G-KEY', fetchFn });
  const res = await app.inject({ method: 'POST', url: '/admin/api/youtube/3/image/generate', payload: { prompt: '밤의 재즈 바' } });
  assert.equal(res.statusCode, 200);
  const meta = await sharp(Buffer.from(res.json().image, 'base64')).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 1280, 720]);
  assert.equal(sent.init.headers['x-goog-api-key'], 'G-KEY');
  assert.ok(!sent.url.includes('G-KEY'));
  assert.equal(sent.body.input[0].text, '밤의 재즈 바');
  assert.equal(sent.body.response_format.aspect_ratio, '16:9');
  assert.equal(db.calls.length, 0);
});

test('AI 이미지 만들기: 키 없음 503, 빈 설명 400, 이미지가 없거나 오류면 502', async () => {
  const post = async (options, prompt = '설명') => {
    const { app } = await appWith(options);
    return app.inject({ method: 'POST', url: '/admin/api/youtube/3/image/generate', payload: { prompt } });
  };
  assert.equal((await post({ geminiKey: '' })).statusCode, 503);
  assert.equal((await post({ geminiKey: 'K' }, ' ')).statusCode, 400);
  assert.equal((await post({ geminiKey: 'K', fetchFn: async () => new Response('{"steps":[]}') })).statusCode, 502);
  const denied = await post({ geminiKey: 'K', fetchFn: async () => new Response('{"error":{"message":"API key not valid","status":"INVALID_ARGUMENT"}}', { status: 400 }) });
  assert.equal(denied.statusCode, 502);
  assert.match(denied.json().error, /API key not valid/);
});

test('이미지 저장: 공개 주소로 바꾸고, 이미지가 아니면 400, 없는 항목은 404', async () => {
  const { app, db } = await appWith();
  const put = (id, image) =>
    app.inject({ method: 'PUT', url: `/admin/api/youtube/${id}/image`, payload: { image }, headers: { host: 'mhz.example.com', 'x-forwarded-proto': 'https' } });
  assert.equal((await put(3, (await jpegOf(400, 300)).toString('base64'))).statusCode, 200);
  assert.match(db.calls.at(-1).params[2], /^https:\/\/mhz\.example\.com\/music\/youtube\/image\/3\?v=\d+$/);
  const before = db.calls.length;
  for (const bad of [undefined, '', 5, Buffer.from('글자').toString('base64')]) assert.equal((await put(3, bad)).statusCode, 400);
  assert.equal(db.calls.length, before);
  assert.equal((await put(404, null)).statusCode, 404);
});
