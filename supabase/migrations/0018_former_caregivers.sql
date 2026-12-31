-- Keeps people's names on what they logged after they leave or are removed.
--
-- Safe to apply before or after the app update. Without it, the app keeps
-- crediting them as "another caregiver".
--
-- Only a name: the household no longer needs their email address or photo.
-- Without a display name it is the part of their email before the @, which is
-- how their records were credited while they were here.
create or replace function list_former_caregivers(target_household_id uuid)
returns table (user_id uuid, name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_household_member(target_household_id) then
    raise exception 'not a member of this household';
  end if;

  return query
    select hm.user_id, coalesce(hm.display_name, split_part(u.email::text, '@', 1))
    from household_members hm
    join auth.users u on u.id = hm.user_id
    where hm.household_id = target_household_id
      and hm.status = 'removed';
end;
$$;

revoke all on function list_former_caregivers(uuid) from public, anon;
grant execute on function list_former_caregivers(uuid) to authenticated;
