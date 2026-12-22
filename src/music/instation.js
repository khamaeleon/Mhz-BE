// 예전 앱 버전에 고정돼 있는 인라이브 인스테이션 17채널의 id.
// 채널 정보는 podcast_channels 로 옮겼다. GET /music/settings 가 예전 앱에 숨길 채널을 알려 줄 때만 쓴다.

export const INSTATION_IDS = [
  61539, 61540, 61541, 61542, 61543, 375630, 377542, 61544, 445734, 445735, 445736, 445738, 61545, 61546, 61547, 61548, 61549,
].map((seq) => `inlive-${seq}`);

/** 예전 앱용 설정: 꺼졌거나 삭제된 인스테이션은 숨기고, 순서는 뮤직·그 밖으로 나눠 준다 */
export function legacySettings(activeRows) {
  const active = new Set(activeRows.map((r) => r.id));
  const ids = (music) => activeRows.filter((r) => (r.category === 'music') === music).map((r) => r.id);
  return { hidden_instation: INSTATION_IDS.filter((id) => !active.has(id)), order_music: ids(true), order_asmr: ids(false) };
}
