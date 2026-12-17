-- B-02: 서비스 전체 사후진단 링크 활성화 허용 (REQ-P-007). 검토 전용 / 아직 실제 DB에 적용하지 않았다.
-- 적용 주체: 사용자·ChatGPT(실제 DB 변경 담당). 승인 후, b01-post-identity-link.sql 적용 뒤에만 실행한다.
-- 복구: b02-post-link-activation.rollback.sql (활성 사후 링크가 없을 때만 제약을 다시 건다).
-- 이 파일이 하는 일은 하나다: 제약 public_intake_links_post_disabled 만 제거한다.
--   기존 제약: CHECK (phase = 'pre' OR enabled = false)
-- 데이터는 건드리지 않는다. 기존 사후 링크는 모두 비활성 그대로이며 일괄 활성화하지 않는다.
-- 활성화는 관리자 화면(Edge secondcareer-admin-public-intake-links)에서 링크별로, 서버 준비 상태 확인 후에만 가능하다.
-- 적용 순서: (1) Edge secondcareer-admin-public-intake-links 새 버전 배포 → (2) 이 SQL → (3) 프런트 빌드 배포
--   → (4) 환경변수 SECONDCAREER_POST_LINK_ENABLED=true, SECONDCAREER_POST_MATCH_PEPPER(16자 이상, 출력·Git 금지) 설정.
--   환경변수 설정 전에는 관리자 함수가 사후 링크 활성화를 POST_NOT_CONFIGURED(503)로 거부한다.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

do $check$
declare def text;
begin
  if to_regclass('public.public_intake_links') is null then
    raise exception 'B02_SCHEMA_REVIEW_REQUIRED: public_intake_links is missing';
  end if;
  if to_regclass('public.post_link_sessions') is null then
    raise exception 'B02_SCHEMA_REVIEW_REQUIRED: apply b01-post-identity-link.sql first';
  end if;
  select pg_get_constraintdef(c.oid) into def from pg_constraint c
   where c.conrelid='public.public_intake_links'::regclass and c.conname='public_intake_links_post_disabled';
  if def is null then
    raise exception 'B02_SCHEMA_REVIEW_REQUIRED: constraint public_intake_links_post_disabled is already absent';
  end if;
  -- The stored text depends on the column type, so it is matched by meaning, not by exact spelling.
  if def !~ '^CHECK' or def !~ 'phase' or def !~ 'enabled' or def !~ 'pre' or def ~ '[<>]' or def ~* 'expires|company|project' then
    raise exception 'B02_SCHEMA_REVIEW_REQUIRED: reviewed constraint differs: %',def;
  end if;
end
$check$;

alter table public.public_intake_links drop constraint public_intake_links_post_disabled;

notify pgrst, 'reload schema';
commit;

-- 적용 후 확인(읽기 전용):
--   select count(*) from pg_constraint where conrelid='public.public_intake_links'::regclass and conname='public_intake_links_post_disabled';  -- 0
--   select count(*) from public.public_intake_links where phase='post' and enabled;                                                          -- 0 (일괄 활성화 없음)
