// 어드민 '유튜브' 탭 API (adminRoutes 안에서 등록 — 로그인·Origin 검사 훅이 그대로 적용된다)
//
// GET    /admin/api/youtube/search?mode=title|url|handle&q=&type=playlist|video&pageToken=   유튜브 검색(등록 여부 표시)
//        title: 제목 검색(100 유닛) · url: 영상·재생목록 주소나 id(1 유닛, type 무시) · handle: @핸들 채널의 재생목록/영상(2~3 유닛)
// GET    /admin/api/youtube                                        등록한 목록
// POST   /admin/api/youtube {kind, ytId, title?, channelTitle?, thumbnail?}   추가(퍼가기 가능한지 확인 후)
// PUT    /admin/api/youtube/:id {title?, is_active?, sort_order?}   제목·앱 노출 켜기/끄기·순서
// POST   /admin/api/youtube/:id/image/generate {prompt}            AI(Gemini)로 이미지 만들기 → {image: base64 JPEG}. 저장은 하지 않는다
// PUT    /admin/api/youtube/:id/image {image}                      이미지 저장(base64). null 이면 원래 유튜브 이미지로
// DELETE /admin/api/youtube/:id                                    삭제
//
// query·apiKey·fetchFn 은 테스트에서 바꿔 넣을 수 있게 옵션으로 받는다.

import {
  checkEmbeddable,
  KINDS,
  lookupYoutube,
  parseAddBody,
  parseHandle,
  parseYoutubeUrl,
  searchByHandle,
  SEARCH_MODES,
  searchYoutube,
} from '../music/youtube.js';
import { generateCover, toCover } from '../music/youtube-image.js';

export default async function youtubeAdminRoutes(
  app,
  { query, apiKey = process.env.YOUTUBE_API_KEY ?? '', geminiKey = process.env.GEMINI_API_KEY ?? '', fetchFn = fetch },
) {
  app.get('/admin/api/youtube/search', async (req, reply) => {
    if (!apiKey) return reply.code(503).send({ error: '서버 .env 에 YOUTUBE_API_KEY 가 없어요' });
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const type = String(req.query.type ?? 'playlist');
    const pageToken = String(req.query.pageToken ?? '').slice(0, 100) || undefined;
    const mode = String(req.query.mode ?? 'title');
    if (!SEARCH_MODES.includes(mode)) return reply.code(400).send({ error: '검색 방식이 올바르지 않아요' });
    if (!q) return reply.code(400).send({ error: '검색어를 넣어 주세요' });
    if (!KINDS.includes(type)) return reply.code(400).send({ error: '재생목록 또는 영상만 검색할 수 있어요' });
    let result;
    try {
      if (mode === 'url') {
        // @핸들 주소를 넣었으면 핸들 검색으로
        const handle = /youtube\.com\/@/i.test(q) ? parseHandle(q) : null;
        const target = handle ? null : parseYoutubeUrl(q);
        if (handle) result = await searchByHandle({ handle, type, apiKey, pageToken, fetchFn });
        else if (target) result = await lookupYoutube({ ...target, apiKey, fetchFn });
        else return reply.code(400).send({ error: '유튜브 영상·재생목록 주소나 id 를 넣어 주세요' });
      } else if (mode === 'handle') {
        const handle = parseHandle(q);
        if (!handle) return reply.code(400).send({ error: '핸들 형식이 아니에요 (예: @channelname)' });
        result = await searchByHandle({ handle, type, apiKey, pageToken, fetchFn });
        if (!result.channel) return reply.code(404).send({ error: `@${handle} 채널을 찾지 못했어요` });
      } else {
        result = await searchYoutube({ q, type, apiKey, pageToken, fetchFn });
      }
    } catch (err) {
      req.log.warn({ err }, '유튜브 검색 실패');
      return reply.code(502).send({ error: `유튜브 검색 실패: ${err.message}` });
    }
    const registered = new Set((await query('select kind, yt_id from music_youtube')).map((r) => `${r.kind}:${r.yt_id}`));
    return {
      items: result.items.map((i) => ({ ...i, registered: registered.has(`${i.kind}:${i.ytId}`) })),
      nextPageToken: result.nextPageToken,
      channel: result.channel ?? null,
    };
  });

  app.get('/admin/api/youtube', async () => ({
    items: await query(
      `select *, exists (select 1 from music_youtube_image i where i.youtube_id = music_youtube.id) as has_custom_image
         from music_youtube order by sort_order, id`,
    ),
  }));

  app.post('/admin/api/youtube', async (req, reply) => {
    const parsed = parseAddBody(req.body);
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
    const { kind, ytId, title, channelTitle, thumbnail } = parsed.value;
    let embed;
    try {
      embed = await checkEmbeddable(kind, ytId, fetchFn);
    } catch (err) {
      return reply.code(502).send({ error: `유튜브 확인 실패: ${err.message}` });
    }
    if (!embed.ok) return reply.code(400).send({ error: '다른 앱에서 재생(퍼가기)이 막혀 있거나 없는 항목이에요' });
    const rows = await query(
      `insert into music_youtube (kind, yt_id, title, channel_title, thumbnail_url, sort_order)
       values ($1, $2, $3, $4, $5, coalesce((select max(sort_order) from music_youtube), 0) + 10)
       on conflict (kind, yt_id) do update
         set title = excluded.title, channel_title = excluded.channel_title,
             thumbnail_url = coalesce(excluded.thumbnail_url, music_youtube.thumbnail_url), is_active = true
       returning *`,
      // 제목·채널은 어드민이 검색 결과에서 본 값 우선(oEmbed 는 앨범 재생목록에 'Top songs' 처럼 일반 제목을 준다)
      [kind, ytId, title || embed.title || ytId, channelTitle || embed.author || null, thumbnail],
    );
    req.log.info({ kind, ytId }, '어드민 유튜브 추가');
    return { ok: true, item: rows[0] };
  });

  const parseId = (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      reply.code(400).send({ error: '잘못된 id' });
      return null;
    }
    return id;
  };

  app.put('/admin/api/youtube/:id', async (req, reply) => {
    const id = parseId(req, reply);
    if (id === null) return reply;
    const { is_active: isActive, sort_order: sortOrder } = req.body ?? {};
    let { title } = req.body ?? {};
    if (isActive === undefined && sortOrder === undefined && title === undefined) return reply.code(400).send({ error: '바꿀 값이 없어요' });
    if (isActive !== undefined && typeof isActive !== 'boolean') return reply.code(400).send({ error: 'is_active 가 올바르지 않아요' });
    if (sortOrder !== undefined && !Number.isInteger(sortOrder)) return reply.code(400).send({ error: 'sort_order 가 올바르지 않아요' });
    if (title !== undefined) {
      title = typeof title === 'string' ? title.trim() : '';
      if (!title || title.length > 200) return reply.code(400).send({ error: '제목은 1~200자로 넣어 주세요' });
    }
    const rows = await query(
      `update music_youtube
          set is_active = coalesce($2, is_active), sort_order = coalesce($3, sort_order), title = coalesce($4, title)
        where id = $1 returning id`,
      [id, isActive ?? null, sortOrder ?? null, title ?? null],
    );
    if (!rows[0]) return reply.code(404).send({ error: '없는 항목이에요' });
    return { ok: true };
  });

  app.post('/admin/api/youtube/:id/image/generate', async (req, reply) => {
    if (parseId(req, reply) === null) return reply;
    if (!geminiKey) return reply.code(503).send({ error: '서버 .env 에 GEMINI_API_KEY 가 없어요' });
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt || prompt.length > 1000) return reply.code(400).send({ error: '이미지 설명은 1~1000자로 넣어 주세요' });
    try {
      const jpeg = await generateCover({ prompt, apiKey: geminiKey, fetchFn });
      return { image: jpeg.toString('base64') };
    } catch (err) {
      req.log.warn({ err }, 'AI 이미지 생성 실패');
      const message = err.name === 'TimeoutError' ? '시간이 너무 오래 걸려요. 잠시 뒤 다시 시도해 주세요' : err.message;
      return reply.code(502).send({ error: `이미지 생성 실패: ${message}` });
    }
  });

  app.put('/admin/api/youtube/:id/image', async (req, reply) => {
    const id = parseId(req, reply);
    if (id === null) return reply;
    const image = req.body?.image;
    let rows;
    if (image === null) {
      rows = await query(
        `with removed as (delete from music_youtube_image where youtube_id = $1 returning youtube_id)
         update music_youtube
            set thumbnail_url = case when exists (select 1 from removed) then original_thumbnail_url else thumbnail_url end
          where id = $1 returning thumbnail_url`,
        [id],
      );
    } else {
      if (typeof image !== 'string' || !image) return reply.code(400).send({ error: '이미지가 없어요' });
      let jpeg;
      try {
        jpeg = await toCover(Buffer.from(image, 'base64'));
      } catch {
        return reply.code(400).send({ error: '이미지 파일이 아니에요' });
      }
      // 앱이 받는 주소라 절대 주소로 저장한다(ALB 뒤라 https 여부는 x-forwarded-proto)
      const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol;
      const url = `${proto}://${req.headers.host}/music/youtube/image/${id}?v=${Date.now()}`;
      // 원래 주소는 처음 바꿀 때만 남긴다(이미 바꾼 이미지의 주소로 덮지 않게)
      rows = await query(
        `with saved as (
           insert into music_youtube_image (youtube_id, jpeg) select id, $2 from music_youtube where id = $1
           on conflict (youtube_id) do update set jpeg = excluded.jpeg)
         update music_youtube
            set original_thumbnail_url = case when exists (select 1 from music_youtube_image where youtube_id = $1)
                                              then original_thumbnail_url else thumbnail_url end,
                thumbnail_url = $3
          where id = $1 returning thumbnail_url`,
        [id, jpeg, url],
      );
    }
    if (!rows[0]) return reply.code(404).send({ error: '없는 항목이에요' });
    return { ok: true, thumbnail_url: rows[0].thumbnail_url };
  });

  app.delete('/admin/api/youtube/:id', async (req, reply) => {
    const id = parseId(req, reply);
    if (id === null) return reply;
    const rows = await query('delete from music_youtube where id = $1 returning id', [id]);
    if (!rows[0]) return reply.code(404).send({ error: '없는 항목이에요' });
    return { ok: true };
  });
}
