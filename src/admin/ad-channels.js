/** 광고 설정용 채널 목록. music = 팟캐스트 뮤직 카테고리 + 라이브, asmr = 그 밖의 팟캐스트 카테고리(키 이름은 예전 그대로).
 * 방송이 끝난 라이브·삭제된 유튜브의 기존 지면도 보존한다. */
export default async function adChannelRoutes(app, { query, getLiveRooms }) {
  app.get('/admin/api/ad-channels/:group', async (req, reply) => {
    const { group } = req.params;
    if (!['music', 'youtube', 'asmr'].includes(group)) return reply.code(400).send({ error: '잘못된 광고 분류' });
    const [stored] = await query('select value from app_config where key = $1', [`${group}_audio_ads`]);
    let channels = [];
    let warning = null;
    if (group === 'music' || group === 'asmr') {
      const rows = await query('select id, name, category, is_active from podcast_channels order by sort_order, id');
      channels = rows.filter((c) => (c.category === 'music') === (group === 'music')).map(({ id, name, is_active }) => ({ id, name, is_active }));
      if (group === 'music') try {
        const hidden = await query(`select ref_id from music_hidden where kind = 'live'`);
        const off = new Set(hidden.map((r) => r.ref_id));
        const rooms = await getLiveRooms();
        channels.push(...rooms.map((r) => ({ id: `inlive-live-${r.id}`, name: r.station || r.title, is_active: !off.has(r.id) })));
      } catch {
        warning = '라이브 목록을 받지 못했어요. 기존 지면은 유지되며 인스테이션은 설정할 수 있어요.';
      }
    } else {
      const rows = await query('select kind, yt_id, title, is_active from music_youtube order by sort_order, id');
      channels = rows.map((r) => ({ id: `youtube-${r.kind}-${r.yt_id}`, name: r.title, is_active: r.is_active }));
    }
    const seen = new Set(channels.map((c) => c.id));
    for (const id of Object.keys(stored?.value?.preroll?.channels ?? {})) {
      if (!seen.has(id)) channels.push({ id, name: '기존 지면 · 현재 목록에 없는 채널', is_active: false });
    }
    return { channels, warning };
  });
}
