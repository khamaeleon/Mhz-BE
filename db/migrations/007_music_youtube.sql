-- 앱 뮤직 '유튜브': 어드민 '유튜브' 탭에서 검색해 고른 재생목록·영상 (2026-12-10).
-- 재생은 유튜브 공식 퍼가기 플레이어로만(GET /music/youtube/embed/:kind/:id). 오디오만 떼어 쓰지 않는다.
create table if not exists public.music_youtube (
  id            bigserial primary key,
  kind          text not null check (kind in ('playlist', 'video')),
  yt_id         text not null,
  title         text not null,
  channel_title text,
  thumbnail_url text,
  sort_order    int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (kind, yt_id)
);
