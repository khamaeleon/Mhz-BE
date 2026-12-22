-- 팟캐스트 채널 (어드민 '채널 관리 > 팟캐스트 채널 / 채널 추가').
-- 앱·서버 코드에 고정돼 있던 인라이브 인스테이션 17채널을 DB 로 옮긴다: 뮤직 12채널 → music, ASMR 5채널 → asmr.
-- 노출 여부(music_hidden)와 순서(app_config channel_order_music·channel_order_asmr)는 그대로 이어받는다.
-- 라이브 방송국 숨김(music_hidden kind = live)과 라이브 순서(channel_order_music)는 계속 기존 자리에 둔다.
--   source_type: stream(MP3·AAC 등 바로 재생) | hls(m3u8) | pls | rss(가장 최근 회차를 재생)
--   episode_*  : rss 일 때 서버가 마지막으로 확인한 가장 최근 회차
create sequence if not exists public.podcast_channel_seq;

create table if not exists public.podcast_channels (
  id            text primary key default 'podcast-' || nextval('public.podcast_channel_seq'),
  category      text not null check (category in ('music', 'economy', 'drama', 'novel', 'ebook', 'asmr')),
  name          text not null,
  short_name    text not null,
  description   text,
  cover_url     text,
  source_type   text not null check (source_type in ('stream', 'hls', 'pls', 'rss')),
  url           text not null unique,
  episode_title text,
  episode_url   text,
  episode_at    timestamptz,
  checked_at    timestamptz,
  sort_order    int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

with defs (n, seq, port, img, name, short_name, category) as (
  values
    (1, 61539, 10020, 2, '빌보드 POP 100', 'POP 100', 'music'),
    (2, 61540, 10030, 3, '하루종일 신나는 음악', '신나는', 'music'),
    (3, 61541, 10040, 4, '하루종일 잔잔한 음악', '잔잔한', 'music'),
    (4, 61542, 10050, 5, '가슴을 후벼파는 트로트', '트로트', 'music'),
    (5, 61543, 10060, 6, '아이와 함께 - 창의력과 상상력을 키우는 음악', '키즈', 'music'),
    (6, 375630, 12070, 22, '가을 감성 듬뿍 담은 노래', '가을', 'music'),
    (7, 377542, 12090, 23, '겨울에 어울리는 포근한 노래들', '겨울', 'music'),
    (8, 61544, 10070, 7, '집중할 수 있는 클래식과 뉴에이지', '클래식', 'music'),
    (9, 445734, 12110, 119, '통통 튀는 산뜻한 연주', '산뜻한 연주', 'music'),
    (10, 445735, 12120, 120, '커피와 잘 어울리는 재즈', '재즈', 'music'),
    (11, 445736, 12130, 121, '편안한 독서 & 집중', '독서·집중', 'music'),
    (12, 445738, 12150, 123, '마음이 평온해지는 힐링 피아노 연주', '피아노', 'music'),
    (13, 61545, 12010, 8, '부슬부슬 운치있는 빗소리', '빗소리', 'asmr'),
    (14, 61546, 12020, 9, '해변가로 밀려오는 아름다운 파도소리', '파도소리', 'asmr'),
    (15, 61547, 12030, 10, '포근함을 안겨주는 밤소리', '밤소리', 'asmr'),
    (16, 61548, 12040, 11, '화창한 날씨의 산뜻한 새소리', '새소리', 'asmr'),
    (17, 61549, 12050, 12, '카.공족들을 위한 커피향 같은 소리', '카페', 'asmr')
), saved_order as (
  select o.id, min(o.position) as position
    from app_config c,
         jsonb_array_elements_text(case when jsonb_typeof(c.value) = 'array' then c.value else '[]'::jsonb end) with ordinality as o(id, position)
   where c.key in ('channel_order_music', 'channel_order_asmr')
   group by o.id
)
insert into public.podcast_channels (id, category, name, short_name, cover_url, source_type, url, sort_order, is_active)
select 'inlive-' || d.seq, d.category, d.name, d.short_name,
       'https://cdn.inlive.co.kr/inLive/image/instation/ori_img' || d.img || '.png',
       'stream', 'http://live01.inlive.co.kr:' || d.port || '/',
       10 * row_number() over (order by d.category = 'asmr', s.position nulls last, d.n),
       not exists (select 1 from music_hidden h where h.kind = 'instation' and h.ref_id = 'inlive-' || d.seq)
  from defs d
  left join saved_order s on s.id = 'inlive-' || d.seq
on conflict do nothing;
