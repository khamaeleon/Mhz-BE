/** 저장되지 않은 새 채널은 원래 순서대로 뒤에 붙인다. */
export function sortByChannelOrder(items, ids, getId = (item) => item.id) {
  const rank = new Map((Array.isArray(ids) ? ids : []).map((id, index) => [id, index]));
  return [...items].sort((a, b) => (rank.get(getId(a)) ?? Infinity) - (rank.get(getId(b)) ?? Infinity));
}
export async function readChannelOrder(query, group) {
  const [row] = await query('select value from app_config where key = $1', [`channel_order_${group}`]);
  return Array.isArray(row?.value) ? row.value : [];
}
