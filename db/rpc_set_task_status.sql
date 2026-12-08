-- member-only status change: security definer, checks ownership, updates status column only
create or replace function public.set_task_status(p_task text, p_status text)
returns public.tasks
language plpgsql security definer set search_path = public as $$
declare
  v_row public.tasks;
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

  update public.tasks
     set status = p_status, updated_at = now()
   where id = p_task
  returning * into v_row;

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
