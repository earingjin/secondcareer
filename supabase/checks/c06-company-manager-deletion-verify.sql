-- Read-only verification after c06-company-manager-deletion.sql is applied (approved environment). Writes nothing.
-- Every row should report ok = true.
select 'status check allows deleted' as item,
  pg_get_constraintdef(c.oid) like '%deleted%' as ok
from pg_constraint c where c.conrelid='public.company_manager_accounts'::regclass and c.conname='company_manager_accounts_status_check'
union all
select 'events table: RLS on, service_role select only',
  (select relrowsecurity from pg_class where oid='public.company_manager_access_events'::regclass)
  and has_table_privilege('service_role','public.company_manager_access_events','SELECT')
  and not has_table_privilege('service_role','public.company_manager_access_events','INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated','public.company_manager_access_events','SELECT,INSERT,UPDATE,DELETE')
union all
select 'delete RPC: service_role only',
  has_function_privilege('service_role','public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid)','EXECUTE')
union all
select 'status guard trigger enabled',
  exists(select 1 from pg_trigger where tgrelid='public.company_manager_accounts'::regclass and tgname='company_manager_accounts_status_guard' and tgenabled='O')
union all
select 'access guard trigger enabled',
  exists(select 1 from pg_trigger where tgrelid='public.company_manager_access'::regclass and tgname='company_manager_access_insert_guard' and tgenabled='O')
union all
select 'no account row lost (accounts >= access managers)',
  (select count(*) from public.company_manager_accounts) >= (select count(distinct manager_user_id) from public.company_manager_access);
