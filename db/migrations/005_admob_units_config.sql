-- 앱 AdMob 광고 단위 ID 설정 (2026-12-01). 앱이 GET /config 의 admob_units 키로 읽고, 어드민 페이지(/admin)에서 고친다.
--   live_native     : LIVE 탭 그리드 네이티브 광고
--   schedule_banner : 편성 탭 배너
-- 플랫폼(ios/android)별로 따로 둔다. 지금은 두 플랫폼 모두 앱에 넣어 둔 값과 같다.
-- 앱 ID 는 빌드(app.json)에 들어가므로 여기 없다. 이미 값이 있으면 덮어쓰지 않는다.

insert into public.app_config (key, value) values (
  'admob_units',
  '{
    "live_native":     { "ios": "ca-app-pub-9915958496688455/4704201060", "android": "ca-app-pub-9915958496688455/4704201060" },
    "schedule_banner": { "ios": "ca-app-pub-9915958496688455/1456125156", "android": "ca-app-pub-9915958496688455/1456125156" }
  }'::jsonb
)
on conflict (key) do nothing;
