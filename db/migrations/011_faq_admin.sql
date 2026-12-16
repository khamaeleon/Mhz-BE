-- FAQ 어드민 관리 (2026-12-16).
-- 003_initial_faqs_notice.sql 의 FAQ 8개가 운영 DB 에 두 번 들어가(id 1~8, 9~16) 앱에 질문이 두 개씩 보였다.
-- 질문·답변이 똑같은 행은 가장 먼저 들어간 것(id 가 작은 것)만 남긴다.
delete from public.faqs f
using public.faqs keep
where keep.question = f.question and keep.answer = f.answer and keep.id < f.id;

-- 어드민에서 내용을 지우지 않고 앱에서만 숨길 수 있게 한다. 기존 FAQ 는 게시 상태 유지.
alter table public.faqs add column is_published boolean not null default true;
