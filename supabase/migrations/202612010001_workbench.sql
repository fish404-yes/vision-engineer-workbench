begin;
create schema if not exists workbench_private;
revoke all on schema workbench_private from public, anon, authenticated;
grant usage on schema workbench_private to authenticated;

create table workbench_private.authorized_users (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table workbench_private.authorized_users enable row level security;
revoke all on workbench_private.authorized_users from public, anon, authenticated;

create function workbench_private.is_authorized() returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null
    and coalesce((select auth.jwt())->>'is_anonymous', 'false') = 'false'
    and exists (select 1 from workbench_private.authorized_users where user_id = (select auth.uid()));
$$;
revoke all on function workbench_private.is_authorized() from public, anon, authenticated;
grant execute on function workbench_private.is_authorized() to authenticated;

create table workbench_private.workspace (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0,
  data jsonb not null default '{"projects":[],"stations":[],"tickets":[],"tasks":[],"records":[],"versions":[]}',
  last_token uuid,
  updated_at timestamptz not null default now()
);
alter table workbench_private.workspace enable row level security;
revoke all on workbench_private.workspace from public, anon, authenticated;
grant select, insert, update on workbench_private.workspace to authenticated;
create policy personal_workspace on workbench_private.workspace for all to authenticated
using (user_id = (select auth.uid()) and (select workbench_private.is_authorized()))
with check (user_id = (select auth.uid()) and (select workbench_private.is_authorized()));

create function public.workbench_read() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  payload jsonb;
begin
  if not workbench_private.is_authorized() then
    raise exception 'WORKBENCH_FORBIDDEN' using errcode = '42501';
  end if;
  insert into workbench_private.workspace (user_id) values (auth.uid()) on conflict do nothing;
  select jsonb_build_object('revision', revision, 'data', data) into payload
  from workbench_private.workspace where user_id = auth.uid();
  return payload;
end;
$$;

create function public.workbench_save(expected_revision bigint, save_token uuid, workspace_data jsonb) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  previous workbench_private.workspace%rowtype;
  saved_revision bigint;
  collection text;
begin
  if not workbench_private.is_authorized() then
    raise exception 'WORKBENCH_FORBIDDEN' using errcode = '42501';
  end if;
  if expected_revision is null or save_token is null or workspace_data is null
     or jsonb_typeof(workspace_data) <> 'object' or pg_column_size(workspace_data) > 8 * 1024 * 1024 then
    raise exception 'WORKBENCH_INVALID' using errcode = '22023';
  end if;
  foreach collection in array array['projects','stations','tickets','tasks','records','versions'] loop
    if jsonb_typeof(workspace_data->collection) is distinct from 'array' then
      raise exception 'WORKBENCH_INVALID' using errcode = '22023';
    end if;
  end loop;
  select * into previous from workbench_private.workspace where user_id = auth.uid() for update;
  if not found then
    raise exception 'WORKBENCH_CONFLICT' using errcode = '40001';
  end if;
  if previous.last_token = save_token and previous.data = workspace_data then
    return previous.revision;
  end if;
  if previous.revision <> expected_revision then
    raise exception 'WORKBENCH_CONFLICT' using errcode = '40001';
  end if;
  update workbench_private.workspace
    set revision = previous.revision + 1, data = workspace_data, last_token = save_token, updated_at = now()
    where user_id = auth.uid() returning revision into saved_revision;
  if not found then
    raise exception 'WORKBENCH_FORBIDDEN' using errcode = '42501';
  end if;
  return saved_revision;
end;
$$;

revoke all on function public.workbench_read() from public, anon, authenticated;
revoke all on function public.workbench_save(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.workbench_read() to authenticated;
grant execute on function public.workbench_save(bigint, uuid, jsonb) to authenticated;
commit;