-- B-02 복구 SQL (b02-post-link-activation.sql 을 되돌린다). 실행 전 승인 필요. 아직 실행하지 않았다.
-- 먼저 활성 사후 링크를 관리자 화면에서 모두 비활성화한다. 활성 사후 링크가 남아 있으면 이 SQL은 아무것도 바꾸지 않고 멈춘다.
-- 사후 응답·세션·링크 행은 삭제하지 않는다.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

do $check$
begin
  if exists(select 1 from pg_constraint where conrelid='public.public_intake_links'::regclass and conname='public_intake_links_post_disabled') then
    raise exception 'B02_ROLLBACK_REVIEW_REQUIRED: constraint already exists';
  end if;
  if exists(select 1 from public.public_intake_links where phase='post' and enabled) then
    raise exception 'B02_ROLLBACK_REVIEW_REQUIRED: disable all post links first';
  end if;
end
$check$;

alter table public.public_intake_links add constraint public_intake_links_post_disabled check (phase = 'pre' or enabled = false);

notify pgrst, 'reload schema';
commit;
