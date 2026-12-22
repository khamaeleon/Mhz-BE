// 팟캐스트 채널: 주소 형식 판별 · RSS 해석 · 어드민 API
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { test } from 'node:test';

import Fastify from 'fastify';

import podcastAdminRoutes, { parsePodcastBody } from '../src/admin/podcasts.js';
import podcastRoutes, { inspectSource, parseFeed, parseSourceUrl, publicChannel } from '../src/music/podcasts.js';

const lookup = async () => [{ address: '93.184.216.34' }];
const answer = (body, type, init = {}) => async () => new Response(body, { ...init, headers: { 'content-type': type, ...init.headers } });
const inspect = (fetchFn, url = 'https://a.example/x') => inspectSource(url, { fetchFn, lookup });

const RSS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
<image><title>그림</title><url>http://a.example/old.png</url></image>
<title><![CDATA[경제 & 이야기]]></title><description>매일 &lt;b&gt;경제&lt;/b&gt;</description>
<itunes:image href="https://a.example/cover.png?a=1&amp;b=2"/>
<item><title>1화</title><pubDate>Mon, 01 Dec 2026 00:00:00 GMT</pubDate><enclosure url="https://a.example/1.mp3" type="audio/mpeg"/></item>
<item><title>영상</title><pubDate>Fri, 18 Dec 2026 00:00:00 GMT</pubDate><enclosure url="https://a.example/v.mp4" type="video/mp4"/></item>
<item><title>2화</title><pubDate>Thu, 10 Dec 2026 00:00:00 GMT</pubDate><enclosure type="audio/mpeg" url="http://a.example/2.mp3?x=1&amp;y=2"/></item>
</channel></rss>`;

test('RSS: 채널 정보와 가장 최근 오디오 회차(https 로)', () => {
  const feed = parseFeed(RSS);
  assert.equal(feed.title, '경제 & 이야기');
  assert.equal(feed.description, '매일 경제');
  assert.equal(feed.image, 'https://a.example/cover.png?a=1&b=2');
  assert.deepEqual(feed.episode, { title: '2화', url: 'https://a.example/2.mp3?x=1&y=2', at: '2026-12-10T00:00:00.000Z' });
  assert.equal(parseFeed('<html></html>'), null);
});

test('형식 판별: 스트림·HLS·PLS·RSS, 그 밖은 안내 문구', async () => {
  assert.equal((await inspect(answer('x', 'audio/mpeg'))).type, 'stream');
  assert.equal((await inspect(answer(new Uint8Array([255, 251, 0]), 'application/octet-stream'))).type, 'stream');
  assert.equal((await inspect(answer('#EXTM3U\n#EXT-X-VERSION:3', 'application/vnd.apple.mpegurl'))).type, 'hls');
  assert.equal((await inspect(answer('#EXTM3U\n#EXT-X-VERSION:3', 'audio/x-mpegurl'))).type, 'hls');
  assert.equal((await inspect(answer('[playlist]\nFile1=https://a.example/s\nTitle1=방송', 'audio/x-scpls'))).title, '방송');
  assert.equal((await inspect(answer(RSS, 'application/rss+xml'))).episode.title, '2화');
  await assert.rejects(inspect(answer('[playlist]\nFile1=http://a.example/s', 'audio/x-scpls')), /https/);
  await assert.rejects(inspect(answer('<html>', 'text/html')), /재생할 수 있는 주소가 아니에요/);
  await assert.rejects(inspect(answer('<rss><channel></channel></rss>', 'text/xml')), /회차가 없어요/);
  await assert.rejects(inspect(answer('', 'text/plain', { status: 404 })), /404/);
});

test('주소 제한: http 는 인라이브만, 내부망과 내부망으로 옮기는 주소는 막는다', async () => {
  assert.equal(parseSourceUrl(' http://live01.inlive.co.kr:10020/ ').port, '10020');
  for (const bad of ['http://a.example/', 'ftp://a.example/', 'file:///etc/passwd', 'x', '', 'https://u:p@a.example/', 'http://inlive.co.kr.evil.example/']) assert.throws(() => parseSourceUrl(bad));
  const never = async () => { throw new Error('호출하면 안 됨'); };
  for (const url of ['https://127.0.0.1/', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/']) await assert.rejects(inspect(never, url), /쓸 수 없는 주소/);
  await assert.rejects(inspectSource('https://a.example/', { fetchFn: never, lookup: async () => [{ address: '172.31.39.16' }] }), /쓸 수 없는 주소/);
  await assert.rejects(inspect(async () => new Response(null, { status: 302, headers: { location: 'https://10.0.0.1/' } })), /쓸 수 없는 주소/);
});

test("SHOUTcast v1 의 'ICY 200 OK' 응답은 스트림으로 본다", async (t) => {
  const server = createServer((s) => { s.on('error', () => {}); s.end('ICY 200 OK\r\ncontent-type:audio/aacp\r\n\r\nabc'); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); t.after(() => server.close());
  const fetchFn = (_url, init) => fetch(`http://127.0.0.1:${server.address().port}/`, init);
  assert.equal((await inspect(fetchFn, 'http://live01.inlive.co.kr:10020/')).type, 'stream');
});

test('입력 검사: 추가는 필수 항목, 수정은 보낸 항목만', () => {
  const ok = { url: 'https://a.example/', name: ' 이름 ', category: 'ebook' };
  assert.deepEqual(parsePodcastBody(ok, { create: true }).value, { name: '이름', short_name: '이름', category: 'ebook', url: 'https://a.example/', cover_url: null, description: null });
  assert.deepEqual(parsePodcastBody({ category: 'music' }).value, { category: 'music' });
  for (const bad of [{ ...ok, name: ' ' }, { ...ok, category: 'sports' }, { ...ok, url: '' }, { ...ok, cover_url: 'http://a.example/a.png' }, { ...ok, description: 'x'.repeat(501) }]) assert.ok(parsePodcastBody(bad, { create: true }).error);
  assert.ok(parsePodcastBody({}).error);
  assert.ok(parsePodcastBody({ is_active: 'no' }).error);
});

test('어드민: 추가는 판별 결과를 저장하고, 카테고리만 바꿀 때는 주소를 다시 확인하지 않는다', async (t) => {
  const calls = []; let inspected = 0;
  const app = Fastify(); t.after(() => app.close());
  await app.register(podcastAdminRoutes, {
    inspect: async (url) => { inspected++; return { type: 'rss', url, episode: { title: '2화', url: 'https://a.example/2.mp3', at: null } }; },
    query: async (sql, args = []) => {
      calls.push({ sql, args });
      if (sql.startsWith('select *') && args[0] === 'none') return [];
      if (sql.startsWith('insert') && args.includes('https://dup.example/')) throw Object.assign(new Error('dup'), { code: '23505' });
      return [{ id: 'podcast-1', name: '이름', url: 'https://a.example/', source_type: 'rss' }];
    },
  });
  const body = { url: 'https://a.example/', name: '이름', category: 'economy' };
  assert.equal((await app.inject({ method: 'POST', url: '/admin/api/podcasts', payload: body })).statusCode, 201);
  assert.ok(calls.at(-1).args.includes('2화'));
  assert.equal((await app.inject({ method: 'POST', url: '/admin/api/podcasts', payload: { ...body, url: 'https://dup.example/' } })).statusCode, 409);
  inspected = 0;
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/podcasts/podcast-1', payload: { category: 'drama', url: 'https://a.example/' } })).statusCode, 200);
  assert.equal(inspected, 0);
  assert.deepEqual(calls.at(-1).args, ['podcast-1', 'drama']);
  assert.equal((await app.inject({ method: 'PUT', url: '/admin/api/podcasts/none', payload: { category: 'drama' } })).statusCode, 404);
});

test('공개 목록: RSS 는 최근 회차 주소를 주고, 갱신에 실패하면 지난 회차를 유지한다', async (t) => {
  const row = { id: 'podcast-1', category: 'economy', name: '이름', url: 'https://a.example/feed', source_type: 'rss', episode_url: 'https://a.example/1.mp3', episode_title: '1화' };
  assert.equal(publicChannel(row).url, 'https://a.example/1.mp3');
  let done; const updated = new Promise((ok) => { done = ok; });
  const app = Fastify(); t.after(() => app.close());
  await app.register(podcastRoutes, {
    inspect: async () => { throw new Error('down'); },
    query: async (sql, args) => { if (sql.includes('update podcast_channels')) { done(args); return []; } return [row]; },
  });
  const res = await app.inject('/podcasts');
  assert.equal(res.json().channels[0].episode_title, '1화');
  assert.equal(res.json().categories.length, 6);
  assert.deepEqual(await updated, ['podcast-1', null, null, null, 'https://a.example/feed']);
});
