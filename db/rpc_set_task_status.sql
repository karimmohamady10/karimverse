-- member-only status change: security definer, checks ownership, updates status
-- and writes a task_history row (who changed it, from what, to what, when)
create or replace function public.set_task_status(p_task text, p_status text)
returns public.tasks
language plpgsql security definer set search_path = public as $$
declare
  v_row  public.tasks;
  v_old  text;
  v_by   text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_status not in ('new','active','review','done') then
    raise exception 'invalid status %', p_status;
  end if;

  select * into v_row from public.tasks where id = p_task and org_id = public.my_org();
  if v_row.id is null then raise exception 'task not found'; end if;

  if not (public.is_admin()
          or (public.my_role() = 'member' and v_row.owner_id = public.my_member_id())) then
    raise exception 'not allowed';
  end if;

  v_old := v_row.status;
  -- same status: nothing to write, and no history noise on every sync
  if v_old = p_status then return v_row; end if;

  update public.tasks
     set status = p_status, updated_at = now()
   where id = p_task
  returning * into v_row;

  select nullif(name, '') into v_by from public.members where id = public.my_member_id();
  v_by := coalesce(v_by, case when public.is_admin() then 'المالك' else 'عضو' end);

  insert into public.task_history (id, org_id, task_id, at, from_status, to_status, by_label)
  values (p_task || '#s-' || replace(gen_random_uuid()::text, '-', ''),
          v_row.org_id, p_task, now(), v_old, p_status, v_by)
  on conflict (id) do nothing;

  return v_row;
end $$;

revoke all on function public.set_task_status(text, text) from public;
grant execute on function public.set_task_status(text, text) to authenticated;

select proname, prosecdef from pg_proc where proname = 'set_task_status';

-- members may only change status through the function above
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks
  for update to authenticated using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
  for insert to authenticated with check (org_id = public.my_org() and public.is_admin());
