// 어드민 '뮤직 채널' 탭 API (adminRoutes 안에서 등록 — 로그인·Origin 검사 훅이 그대로 적용된다)
//
// GET /admin/api/music-channels                       인스테이션 17채널 + 지금 방송 중인 라이브 + 숨긴(방송 안 하는) 방송국
// PUT /admin/api/music-channels/:kind/:id {is_active}  kind = instation | live. 끄면 music_hidden 에 저장, 켜면 삭제
//
// query·getLiveRooms 는 테스트에서 바꿔 넣을 수 있게 옵션으로 받는다.

import { adminMusicList } from '../music/channels.js';
import { INSTATION_IDS } from '../music/instation.js';

const BSID_RE = /^[a-z0-9]{2,40}$/i;

export default async function musicAdminRoutes(app, { query, getLiveRooms }) {
  const hiddenRows = () => query('select kind, ref_id, label, image_url from music_hidden order by created_at');

  app.get('/admin/api/music-channels', async (req) => {
    let rooms = [];
    let liveError = null;
    try {
      rooms = await getLiveRooms();
    } catch (err) {
      req.log.warn({ err }, '어드민: 인라이브 라이브 목록을 받지 못했어요');
      liveError = '인라이브 라이브 목록을 받지 못했어요';
    }
    return { ...adminMusicList({ rooms, hidden: await hiddenRows() }), liveError };
  });

  app.put('/admin/api/music-channels/:kind/:id', async (req, reply) => {
    const { kind, id } = req.params;
    const isActive = req.body?.is_active;
    if (kind !== 'instation' && kind !== 'live') return reply.code(400).send({ error: '인스테이션 또는 라이브만 바꿀 수 있어요' });
    if (kind === 'instation' && !INSTATION_IDS.has(id)) return reply.code(400).send({ error: '없는 인스테이션 채널이에요' });
    if (kind === 'live' && !BSID_RE.test(id)) return reply.code(400).send({ error: '방송국 id 가 올바르지 않아요' });
    if (typeof isActive !== 'boolean') return reply.code(400).send({ error: 'is_active 가 올바르지 않아요' });

    if (isActive) {
      await query('delete from music_hidden where kind = $1 and ref_id = $2', [kind, id]);
    } else {
      // 라이브 방송국은 방송이 끝난 뒤에도 어드민에서 알아볼 수 있게 이름·이미지를 같이 남긴다
      let label = null;
      let image = null;
      if (kind === 'live') {
        const room = (await getLiveRooms().catch(() => [])).find((r) => r.id === id);
        label = room?.station ?? null;
        image = room?.image ?? null;
      }
      await query(
        `insert into music_hidden (kind, ref_id, label, image_url) values ($1, $2, $3, $4)
         on conflict (kind, ref_id) do update
           set label = coalesce(excluded.label, music_hidden.label), image_url = coalesce(excluded.image_url, music_hidden.image_url)`,
        [kind, id, label, image],
      );
    }
    req.log.info({ kind, id, isActive }, '어드민 뮤직 채널 변경');
    return { ok: true };
  });
}
