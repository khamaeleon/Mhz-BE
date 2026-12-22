// 인라이브 라이브 방송국 숨김(어드민 '팟캐스트 채널 > 라이브 방송').
// music_hidden 에 줄이 있으면 숨김(꺼짐). 라이브 방송국은 지금 방송 중이 아니어도 숨김이 유지된다.

/** 숨긴 라이브 방송국을 앱 목록에서 뺀다 */
export function filterHiddenLive(rooms, hiddenIds) {
  return hiddenIds.size ? rooms.filter((r) => !hiddenIds.has(r.id)) : rooms;
}

/**
 * 어드민 목록. hidden = music_hidden 행들.
 * hiddenOffline: 숨겼는데 지금 방송 목록에는 없는 방송국(다시 켤 수 있게 따로 보여 준다)
 */
export function adminMusicList({ rooms, hidden }) {
  const offLive = new Set(hidden.filter((h) => h.kind === 'live').map((h) => h.ref_id));
  const liveIds = new Set(rooms.map((r) => r.id));
  return {
    live: rooms.map((r) => ({ ...r, is_active: !offLive.has(r.id) })),
    hiddenOffline: hidden
      .filter((h) => h.kind === 'live' && !liveIds.has(h.ref_id))
      .map((h) => ({ id: h.ref_id, station: h.label || h.ref_id, image: h.image_url ?? null, is_active: false })),
  };
}
