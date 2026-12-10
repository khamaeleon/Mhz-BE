-- 앱 뮤직에서 숨긴 채널 (어드민 '뮤직 채널' 탭, 2026-12-10). 줄이 있으면 숨김(꺼짐).
--   kind = instation : 인라이브 인스테이션 채널 (ref_id = 앱 채널 id, 예: inlive-61539)
--   kind = live      : 인라이브 회원 라이브 방송국 (ref_id = 방송국 id, 예: vv1vv2) — 방송이 끝나도 숨김 유지
-- label·image_url 은 방송 중이 아닐 때도 어드민에서 알아볼 수 있게 숨길 때의 방송국 이름·이미지를 남긴다.
create table if not exists public.music_hidden (
  kind       text not null check (kind in ('instation', 'live')),
  ref_id     text not null,
  label      text,
  image_url  text,
  created_at timestamptz not null default now(),
  primary key (kind, ref_id)
);
