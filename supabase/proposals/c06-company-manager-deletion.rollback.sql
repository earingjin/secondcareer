-- Rollback of c06-company-manager-deletion.sql. REVIEW ONLY / NOT APPLIED.
-- Refuses when any account is already deleted or any deletion was recorded: a deleted account must never become
-- usable again and its history must stay. In that case keep C-06 and fix forward.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

lock table public.company_manager_accounts, public.company_manager_access in share row exclusive mode;
do $check$
begin
  if to_regclass('public.company_manager_access_events') is null then
    raise exception 'C06_ROLLBACK_REVIEW_REQUIRED: C-06 is not applied';
  end if;
  if exists(select 1 from public.company_manager_accounts where status='deleted')
     or exists(select 1 from public.company_manager_access_events) then
    raise exception 'C06_ROLLBACK_REFUSED: deleted accounts or deletion history exist';
  end if;
end;
$check$;

drop function public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid);
drop trigger company_manager_access_insert_guard on public.company_manager_access;
drop trigger company_manager_accounts_status_guard on public.company_manager_accounts;
drop function public.secondcareer_company_manager_access_guard();
drop function public.secondcareer_company_manager_status_guard();
drop table public.company_manager_access_events;
alter table public.company_manager_accounts drop constraint company_manager_accounts_status_check;
alter table public.company_manager_accounts add constraint company_manager_accounts_status_check
  check (status in ('active','suspended'));
commit;
