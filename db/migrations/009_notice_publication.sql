-- 기존 공지사항은 게시 상태를 유지한다.
alter table public.notices add column is_published boolean not null default true;
