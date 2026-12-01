begin;

-- Preserve V1.0 rows and RPC signatures. V1.1 adds three collections on first use.
create function workbench_private.valid_machine_progress(snapshot jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  machines jsonb := snapshot->'machines';
  tasks jsonb := snapshot->'machineTasks';
  daily jsonb := snapshot->'machineProgress';
begin
  if not (snapshot ?| array['machines','machineTasks','machineProgress']) then
    return true;
  end if;
  if jsonb_typeof(machines) is distinct from 'array'
    or jsonb_typeof(tasks) is distinct from 'array'
    or jsonb_typeof(daily) is distinct from 'array' then
    return false;
  end if;
  return not exists (
    select 1 from jsonb_array_elements(machines) m
    where coalesce(btrim(m->>'id'), '') = '' or coalesce(btrim(m->>'code'), '') = ''
      or coalesce(btrim(m->>'name'), '') = ''
      or not exists (select 1 from jsonb_array_elements(snapshot->'projects') p where p->>'id' = m->>'projectId')
  ) and not exists (
    select 1 from jsonb_array_elements(machines) m group by m->>'id' having count(*) > 1
  ) and not exists (
    select 1 from jsonb_array_elements(machines) m group by m->>'projectId', upper(btrim(m->>'code')) having count(*) > 1
  ) and not exists (
    select 1 from jsonb_array_elements(tasks) t
    where coalesce(btrim(t->>'id'), '') = '' or coalesce(btrim(t->>'title'), '') = ''
      or coalesce(t->>'status','') not in ('todo','doing','verify','done','blocked')
      or not exists (
        select 1 from jsonb_array_elements(machines) m
        where m->>'id' = t->>'machineId' and m->>'projectId' = t->>'projectId'
      )
      or (coalesce(t->>'stationId','') <> '' and not exists (
        select 1 from jsonb_array_elements(snapshot->'stations') s
        where s->>'id' = t->>'stationId' and s->>'projectId' = t->>'projectId'
      ))
  ) and not exists (
    select 1 from jsonb_array_elements(tasks) t group by t->>'id' having count(*) > 1
  ) and not exists (
    select 1 from jsonb_array_elements(daily) d
    where coalesce(d->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(d->>'status','') not in ('todo','doing','verify','done','blocked')
      or coalesce(d->>'createdAt','') = '' or coalesce(d->>'updatedAt','') = ''
      or not exists (
        select 1 from jsonb_array_elements(tasks) t where t->>'id' = d->>'taskId'
        and t->>'machineId' = d->>'machineId' and t->>'projectId' = d->>'projectId'
      )
  ) and not exists (
    select 1 from jsonb_array_elements(daily) d group by d->>'taskId', d->>'date' having count(*) > 1
  );
end;
$$;
revoke all on function workbench_private.valid_machine_progress(jsonb) from public, anon, authenticated;
grant execute on function workbench_private.valid_machine_progress(jsonb) to authenticated;
alter table workbench_private.workspace
  add constraint machine_progress_valid check (workbench_private.valid_machine_progress(data)) not valid;
alter table workbench_private.workspace validate constraint machine_progress_valid;
commit;