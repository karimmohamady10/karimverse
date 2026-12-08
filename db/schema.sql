-- ============================================================
-- KarimVerse — Supabase schema (Postgres + RLS)
-- Run once in the Supabase SQL editor.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- core ----------
create table if not exists public.orgs (
  id         uuid primary key default gen_random_uuid(),
  name       text not null default 'KarimVerse',
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  org_id     uuid references public.orgs(id) on delete set null,
  email      text,
  role       text not null default 'member' check (role in ('owner','manager','member','client')),
  member_id  text,
  project_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.departments (
  id         text primary key,
  org_id     uuid not null references public.orgs(id) on delete cascade,
  name       text not null,
  color      text default '#FFD400',
  desc_text  text default '',
  x          numeric default 0,
  y          numeric default 0,
  sort       int default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.members (
  id               text primary key,
  org_id           uuid not null references public.orgs(id) on delete cascade,
  name             text not null,
  role             text default '',
  dept_id          text,
  type             text not null default 'demo' check (type in ('demo','human','ai')),
  connected        boolean default false,
  availability     text default 'available',
  responsibilities text[] default '{}',
  email            text,
  user_id          uuid references auth.users(id) on delete set null,
  sort             int default 0,
  updated_at       timestamptz not null default now()
);

create table if not exists public.projects (
  id         text primary key,
  org_id     uuid not null references public.orgs(id) on delete cascade,
  name       text not null,
  client     text default '',
  status     text default '',
  sort       int default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id            text primary key,
  org_id        uuid not null references public.orgs(id) on delete cascade,
  title         text not null,
  project_id    text,
  dept_id       text,
  owner_id      text,
  due           date,
  status        text not null default 'new' check (status in ('new','active','review','done')),
  output        text default '',
  next_owner_id text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.task_history (
  id            text primary key,
  org_id        uuid not null references public.orgs(id) on delete cascade,
  task_id       text not null references public.tasks(id) on delete cascade,
  at            timestamptz not null default now(),
  from_status   text,
  to_status     text,
  by_label      text default '',
  delivered     text default '',
  next_owner_id text,
  note          text default ''
);

create table if not exists public.leads (
  id             text primary key,
  org_id         uuid not null references public.orgs(id) on delete cascade,
  name           text not null,
  stage          text default 'جديد',
  last_contact   date,
  next_action    text default '',
  next_action_at date,
  notes          text default '',
  value          numeric,
  sort           int default 0,
  updated_at     timestamptz not null default now()
);

create table if not exists public.app_settings (
  org_id     uuid primary key references public.orgs(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------- indexes ----------
create index if not exists tasks_org_status_idx     on public.tasks(org_id, status);
create index if not exists tasks_org_due_idx        on public.tasks(org_id, due);
create index if not exists tasks_owner_idx          on public.tasks(org_id, owner_id);
create index if not exists task_history_task_idx    on public.task_history(task_id, at desc);
create index if not exists leads_org_stage_idx      on public.leads(org_id, stage);
create index if not exists leads_next_action_idx    on public.leads(org_id, next_action_at);
create index if not exists members_org_idx          on public.members(org_id);
create index if not exists departments_org_idx      on public.departments(org_id);
create index if not exists profiles_org_idx         on public.profiles(org_id);

-- ---------- helpers (security definer: read the caller's own profile without RLS recursion) ----------
create or replace function public.my_org() returns uuid
language sql stable security definer set search_path = public as $$
  select org_id from public.profiles where id = auth.uid()
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.my_member_id() returns text
language sql stable security definer set search_path = public as $$
  select member_id from public.profiles where id = auth.uid()
$$;

create or replace function public.my_project_id() returns text
language sql stable security definer set search_path = public as $$
  select project_id from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('owner','manager') from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.can_see_task(p_task text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tasks t
    where t.id = p_task
      and t.org_id = public.my_org()
      and (
        public.is_admin()
        or (public.my_role() = 'member' and t.owner_id = public.my_member_id())
        or (public.my_role() = 'client' and t.project_id = public.my_project_id())
      )
  )
$$;

-- ---------- first sign-in creates the workspace ----------
create or replace function public.bootstrap_org(p_name text default 'KarimVerse')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_row public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  select * into v_row from public.profiles where id = auth.uid();
  if v_row.id is null then
    insert into public.profiles(id, email, role) values (auth.uid(), null, 'owner')
    returning * into v_row;
  end if;

  if v_row.org_id is not null then
    return v_row.org_id;
  end if;

  insert into public.orgs(name) values (coalesce(nullif(btrim(p_name), ''), 'KarimVerse'))
  returning id into v_org;

  update public.profiles set org_id = v_org, role = 'owner' where id = auth.uid();
  insert into public.app_settings(org_id, data) values (v_org, '{}'::jsonb)
  on conflict (org_id) do nothing;

  return v_org;
end $$;

-- profile row for every new auth user
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------- row level security ----------
alter table public.orgs         enable row level security;
alter table public.profiles     enable row level security;
alter table public.departments  enable row level security;
alter table public.members      enable row level security;
alter table public.projects     enable row level security;
alter table public.tasks        enable row level security;
alter table public.task_history enable row level security;
alter table public.leads        enable row level security;
alter table public.app_settings enable row level security;

-- profiles: a user sees only their own row; nobody edits it from the client
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid());

-- orgs
drop policy if exists orgs_select on public.orgs;
create policy orgs_select on public.orgs
  for select to authenticated using (id = public.my_org());

-- departments
drop policy if exists departments_select on public.departments;
create policy departments_select on public.departments
  for select to authenticated using (org_id = public.my_org());
drop policy if exists departments_write on public.departments;
create policy departments_write on public.departments
  for all to authenticated using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

-- members
drop policy if exists members_select on public.members;
create policy members_select on public.members
  for select to authenticated using (org_id = public.my_org());
drop policy if exists members_write on public.members;
create policy members_write on public.members
  for all to authenticated using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

-- projects
drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects
  for select to authenticated using (org_id = public.my_org());
drop policy if exists projects_write on public.projects;
create policy projects_write on public.projects
  for all to authenticated using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

-- tasks: owner/manager all; member only own; client read-only for their project
drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks
  for select to authenticated using (
    org_id = public.my_org() and (
      public.is_admin()
      or (public.my_role() = 'member' and owner_id = public.my_member_id())
      or (public.my_role() = 'client' and project_id = public.my_project_id())
    )
  );
drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
  for insert to authenticated with check (
    org_id = public.my_org() and (
      public.is_admin()
      or (public.my_role() = 'member' and owner_id = public.my_member_id())
    )
  );
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks
  for update to authenticated using (
    org_id = public.my_org() and (
      public.is_admin()
      or (public.my_role() = 'member' and owner_id = public.my_member_id())
    )
  ) with check (
    org_id = public.my_org() and (
      public.is_admin()
      or (public.my_role() = 'member' and owner_id = public.my_member_id())
    )
  );
drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
  for delete to authenticated using (org_id = public.my_org() and public.is_admin());

-- task_history follows the visibility of its task
drop policy if exists task_history_select on public.task_history;
create policy task_history_select on public.task_history
  for select to authenticated using (org_id = public.my_org() and public.can_see_task(task_id));
drop policy if exists task_history_insert on public.task_history;
create policy task_history_insert on public.task_history
  for insert to authenticated with check (
    org_id = public.my_org() and public.can_see_task(task_id)
    and (public.is_admin() or public.my_role() = 'member')
  );
drop policy if exists task_history_delete on public.task_history;
create policy task_history_delete on public.task_history
  for delete to authenticated using (org_id = public.my_org() and public.is_admin());

-- leads: owner/manager only (clients never see the pipeline)
drop policy if exists leads_select on public.leads;
create policy leads_select on public.leads
  for select to authenticated using (org_id = public.my_org() and public.is_admin());
drop policy if exists leads_write on public.leads;
create policy leads_write on public.leads
  for all to authenticated using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

-- app_settings
drop policy if exists app_settings_select on public.app_settings;
create policy app_settings_select on public.app_settings
  for select to authenticated using (org_id = public.my_org());
drop policy if exists app_settings_write on public.app_settings;
create policy app_settings_write on public.app_settings
  for all to authenticated using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

-- ---------- grants ----------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

-- ---------- realtime ----------
do $$
begin
  alter publication supabase_realtime add table public.tasks;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.departments;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.projects;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.leads;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.task_history;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.app_settings;
exception when duplicate_object then null;
end $$;
