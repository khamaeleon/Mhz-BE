-- 앱 오디오 광고(oaple DSP) 설정 (2026-12-01). 앱이 GET /config 의 audio_ads 키로 읽는다.
-- 나중에 어드민 페이지에서 이 값을 바꾸면 앱에 반영된다(서버 /config 캐시 5분 + 앱은 실행 시 1회 읽음).
--   launch  : 앱 시작 시 1회 재생하는 광고
--   preroll : 사용자가 채널을 고를 때 라디오보다 먼저 재생하는 광고
--   media_script_no   : oaple 광고 지면 ID (https://dsp.oaple.co.kr/audio/ad?mediaScriptNo=...&output=xml)
--   enabled           : false 면 그 광고를 재생하지 않는다
--   min_interval_sec  : 프리롤 횟수 제한. 직전 프리롤이 끝나고 이 시간(초)이 지나야 다시 재생 (0 이면 매번)
-- 이미 값이 있으면(어드민에서 바꾼 뒤 다시 실행 등) 덮어쓰지 않는다.

insert into public.app_config (key, value) values (
  'audio_ads',
  '{
    "launch":  { "enabled": true, "media_script_no": "49003821-554a-437a-b1eb-1512a40570d1" },
    "preroll": { "enabled": true, "media_script_no": "93c12425-79c6-4a31-9ac6-cd23c63839a0", "min_interval_sec": 10 }
  }'::jsonb
)
on conflict (key) do nothing;
