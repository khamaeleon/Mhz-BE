// 어드민에서 고치는 앱 설정(app_config)의 기본값과 검사.
// 앱(MHz-FE src/ads/adSettings.ts)의 기본값과 같게 유지한다. 앱은 GET /config 로 이 값을 읽는다.

// 팟캐스트 채널 id (podcast_channels): 인라이브 인스테이션 inlive-<번호>, 어드민에서 추가한 채널 podcast-<번호>.
// 카테고리를 바꾸면 광고 분류가 옮겨 가므로 분류가 아니라 형식만 검사한다.
const PODCAST_ID_RE = /^(inlive|podcast)-\d{1,12}$/;
const LIVE_ID_RE = /^inlive-live-[a-z0-9]{2,40}$/i;

export const DEFAULTS = {
  // 오디오 광고(oaple DSP): 시작 광고 1회, 채널을 고를 때 라디오보다 먼저 재생하는 광고(프리롤)
  audio_ads: {
    launch: { enabled: true, media_script_no: '49003821-554a-437a-b1eb-1512a40570d1' },
    // media_script_no: 기본 지면 ID(channels 에 없는 채널이 쓴다), channels: 채널 id → 그 채널의 지면 ID
    preroll: {
      enabled: true,
      media_script_no: '93c12425-79c6-4a31-9ac6-cd23c63839a0',
      min_interval_sec: 10,
      channels: {},
    },
  },
  music_audio_ads: { preroll: { enabled: true, media_script_no: '93c12425-79c6-4a31-9ac6-cd23c63839a0', min_interval_sec: 10, channels: {} } },
  // 팟캐스트 광고(뮤직 외 카테고리). 이미 저장된 지면을 잇기 위해 키 이름은 asmr 그대로 둔다
  asmr_audio_ads: { preroll: { enabled: true, media_script_no: '93c12425-79c6-4a31-9ac6-cd23c63839a0', min_interval_sec: 10, channels: {} } },
  youtube_audio_ads: { preroll: { enabled: true, media_script_no: '93c12425-79c6-4a31-9ac6-cd23c63839a0', min_interval_sec: 10, channels: {} } },
  // AdMob 광고 단위 ID. 앱 ID 는 빌드에 들어가므로 여기서 바꿀 수 없다(app.json).
  // enabled: false 면 앱이 그 영역의 광고 칸 자체를 빼고 광고를 요청하지 않는다.
  admob_units: {
    live_native: {
      enabled: true,
      ios: 'ca-app-pub-9915958496688455/4704201060',
      android: 'ca-app-pub-9915958496688455/4704201060',
    },
    schedule_banner: {
      enabled: true,
      ios: 'ca-app-pub-9915958496688455/1456125156',
      android: 'ca-app-pub-9915958496688455/1456125156',
    },
  },
};

export const EDITABLE_KEYS = Object.keys(DEFAULTS);

const MEDIA_SCRIPT_RE = /^[A-Za-z0-9-]{1,64}$/;
const AD_UNIT_RE = /^ca-app-pub-\d{10,20}\/\d{6,12}$/;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** DB 값과 기본값을 합친다(빠진 항목은 기본값) */
export function withDefaults(key, value) {
  const merge = (d, v) => {
    if (!isObj(d)) return v === undefined ? d : v;
    // 빈 객체 기본값은 자유 키 맵(채널별 지면 등): 저장된 값을 그대로 쓴다
    if (Object.keys(d).length === 0) return isObj(v) ? v : {};
    const out = {};
    for (const k of Object.keys(d)) out[k] = merge(d[k], isObj(v) ? v[k] : undefined);
    return out;
  };
  const result = merge(DEFAULTS[key], value);
  if (key === 'asmr_audio_ads') { // 뮤직 설정을 이어받을 때 라이브 방송국 지면은 뺀다
    result.preroll.channels = Object.fromEntries(Object.entries(result.preroll.channels).filter(([id]) => PODCAST_ID_RE.test(id)));
  }
  return result;
}

/**
 * 저장 전 검사. 문제가 있으면 { error }, 아니면 { value }(정해진 항목만 남김).
 * channelIds: 채널별 프리롤 지면을 검사할 때 쓰는 실제 채널 id 목록
 */
export function validate(key, body, { channelIds = [] } = {}) {
  if (!isObj(body)) return { error: '형식이 올바르지 않아요' };

  if (['audio_ads', 'music_audio_ads', 'youtube_audio_ads', 'asmr_audio_ads'].includes(key)) {
    const out = {};
    for (const slot of (key === 'audio_ads' ? ['launch', 'preroll'] : ['preroll'])) {
      const s = body[slot];
      const label = slot === 'launch' ? '시작 광고' : '채널 재생 전 광고';
      if (!isObj(s)) return { error: `${label} 값이 없어요` };
      if (typeof s.enabled !== 'boolean') return { error: `${label} 사용 여부가 올바르지 않아요` };
      const id = typeof s.media_script_no === 'string' ? s.media_script_no.trim() : '';
      if (!MEDIA_SCRIPT_RE.test(id)) return { error: `${label} 지면 ID(mediaScriptNo)가 올바르지 않아요` };
      out[slot] = { enabled: s.enabled, media_script_no: id };
      if (slot === 'preroll') {
        const n = s.min_interval_sec;
        if (!Number.isInteger(n) || n < 0 || n > 86400)
          return { error: '횟수 제한은 0 ~ 86400 사이의 정수(초)로 넣어 주세요' };
        out[slot].min_interval_sec = n;
        // 채널별 지면: 빈 칸이면 기본 지면 ID 를 쓰므로 저장하지 않는다
        const map = s.channels ?? {};
        if (!isObj(map)) return { error: '채널별 지면 값이 올바르지 않아요' };
        out[slot].channels = {};
        for (const [ch, raw] of Object.entries(map)) {
          const validChannel = key === 'audio_ads' ? channelIds.includes(ch)
            : key === 'asmr_audio_ads' ? PODCAST_ID_RE.test(ch)
            : key === 'music_audio_ads' ? PODCAST_ID_RE.test(ch) || LIVE_ID_RE.test(ch)
            : /^youtube-(video|playlist)-[A-Za-z0-9_-]{6,64}$/.test(ch);
          if (!validChannel) return { error: `없는 채널이거나 채널 ID 형식이 잘못됐어요: ${ch}` };
          const v = typeof raw === 'string' ? raw.trim() : '';
          if (!v) continue;
          if (!MEDIA_SCRIPT_RE.test(v)) return { error: `${ch} 채널 지면 ID가 올바르지 않아요` };
          out[slot].channels[ch] = v;
        }
      }
    }
    return { value: out };
  }

  if (key === 'admob_units') {
    const out = {};
    const labels = { live_native: 'LIVE 네이티브', schedule_banner: '편성 배너' };
    for (const area of Object.keys(labels)) {
      const a = body[area];
      if (!isObj(a)) return { error: `${labels[area]} 값이 없어요` };
      // 사용 여부: 예전 형식(값 없음)은 켜짐으로
      const enabled = a.enabled === undefined ? true : a.enabled;
      if (typeof enabled !== 'boolean') return { error: `${labels[area]} 사용 여부가 올바르지 않아요` };
      out[area] = { enabled };
      for (const os of ['ios', 'android']) {
        const id = typeof a[os] === 'string' ? a[os].trim() : '';
        if (!AD_UNIT_RE.test(id))
          return { error: `${labels[area]} ${os === 'ios' ? 'iOS' : 'Android'} 광고 단위 ID 형식이 아니에요 (ca-app-pub-…/…)` };
        out[area][os] = id;
      }
    }
    return { value: out };
  }

  return { error: '고칠 수 없는 설정이에요' };
}
