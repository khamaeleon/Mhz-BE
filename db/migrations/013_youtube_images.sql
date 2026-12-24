-- 어드민에서 바꾼 유튜브 채널 대표 이미지(AI 생성, 2026-12-24). 항목마다 하나, 1280×720 JPEG.
-- 앱은 thumbnail_url(= /music/youtube/image/:id?v=…)로 받는다. original_thumbnail_url 은 '원래 이미지로' 되돌릴 유튜브 주소.
create table if not exists public.music_youtube_image (
  youtube_id bigint primary key references public.music_youtube (id) on delete cascade,
  jpeg       bytea not null
);

alter table public.music_youtube add column if not exists original_thumbnail_url text;
