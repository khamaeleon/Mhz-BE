-- 채널 재생 전 광고(프리롤)를 채널별 지면 ID 로 (2026-12-01).
-- audio_ads.preroll.channels = { "<채널 id>": "<oaple mediaScriptNo>", ... }
--   앱은 고른 채널의 값을 쓰고, 맵에 없는 채널은 preroll.media_script_no(기본 지면 ID)를 쓴다.
-- 처음에는 모든 채널을 같은 지면(93c12425-79c6-4a31-9ac6-cd23c63839a0)으로 채운다. 어드민 페이지(/admin)에서 채널별로 바꾼다.
-- 이미 channels 맵이 있으면(어드민에서 고친 뒤 다시 실행 등) 건드리지 않는다.

insert into public.app_config (key, value) values (
  'audio_ads',
  '{
    "launch":  { "enabled": true, "media_script_no": "49003821-554a-437a-b1eb-1512a40570d1" },
    "preroll": { "enabled": true, "media_script_no": "93c12425-79c6-4a31-9ac6-cd23c63839a0", "min_interval_sec": 10 }
  }'::jsonb
)
on conflict (key) do nothing;

update public.app_config
   set value = jsonb_set(
         value,
         '{preroll,channels}',
         -- 새 DB 에서는 seed 가 마이그레이션 뒤에 돌아 channels 가 비어 있을 수 있어 seed 의 채널 30개도 함께 넣는다
         (select jsonb_object_agg(id, '93c12425-79c6-4a31-9ac6-cd23c63839a0')
            from (select id from public.channels
                  union
                  select unnest(array[
           'kbs-1radio', 'kbs-2radio', 'kbs-cool', 'kbs-classic', 'kbs-3radio', 'kbs-hanminjok',
           'mbc-sfm', 'mbc-fm4u', 'mbc-allthat', 'sbs-love', 'sbs-power', 'sbs-gorealra',
           'ebs-fm', 'ebs-bandi', 'kugak', 'kookbang', 'arirang', 'ytn',
           'tbs-fm', 'tbs-efm', 'tbn-gyeongin', 'cbs-sfm', 'cbs-mfm', 'cbs-joy4u',
           'febc', 'bbs', 'cpbc', 'wbs', 'ifm', 'obs'
                  ])) ids),
         true)
 where key = 'audio_ads'
   and not (value -> 'preroll' ? 'channels');
