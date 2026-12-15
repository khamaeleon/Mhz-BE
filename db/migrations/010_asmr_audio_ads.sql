-- ASMR를 뮤직 광고에서 분리하면서 기존 사용 여부·기본 지면·간격·ASMR 채널 지면을 보존한다.
with source as (
  select coalesce(
    (select value from app_config where key = 'music_audio_ads'),
    '{"preroll":{"enabled":true,"media_script_no":"93c12425-79c6-4a31-9ac6-cd23c63839a0","min_interval_sec":10,"channels":{}}}'::jsonb
  ) as value
)
insert into app_config (key, value)
select 'asmr_audio_ads', jsonb_set(value, '{preroll,channels}', coalesce((
  select jsonb_object_agg(key, val)
  from jsonb_each(coalesce(value #> '{preroll,channels}', '{}'::jsonb)) as channels(key, val)
  where key in ('inlive-61545', 'inlive-61546', 'inlive-61547', 'inlive-61548', 'inlive-61549')
), '{}'::jsonb)) from source
on conflict (key) do nothing;
