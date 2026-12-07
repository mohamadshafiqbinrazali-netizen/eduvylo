-- Home Tutor: admins delete one student (child) from a registration, or the whole registration.
-- Removing the last child deletes the registration. p_child_name guards against a stale list:
-- if the child at that position is no longer the one the admin saw, nothing is changed (HT_STALE).
-- Safe to run more than once.
create or replace function public.hometutor_remove(p_id uuid, p_child int default null, p_child_name text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_kids jsonb;
begin
  if not public.hometutor_is_admin() then raise exception 'HT_FORBIDDEN'; end if;
  select children into v_kids from public.hometutor_registrations where id = p_id for update;
  if not found then raise exception 'HT_NOT_FOUND'; end if;
  if p_child is not null then
    if p_child < 0 or p_child >= jsonb_array_length(v_kids)
       or (v_kids -> p_child ->> 'name') is distinct from p_child_name then
      raise exception 'HT_STALE';
    end if;
    if jsonb_array_length(v_kids) > 1 then
      update public.hometutor_registrations set children = v_kids - p_child where id = p_id;
      return jsonb_build_object('deleted', false, 'children', v_kids - p_child);
    end if;
  end if;
  delete from public.hometutor_registrations where id = p_id;
  return jsonb_build_object('deleted', true);
end $$;

revoke all on function public.hometutor_remove(uuid, int, text) from public, anon;
grant execute on function public.hometutor_remove(uuid, int, text) to authenticated;
