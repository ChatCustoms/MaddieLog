-- Lets a caregiver leave a household.
--
-- Safe to apply before or after the app update. Without it, trying to leave
-- shows an error and changes nothing.
--
-- Nothing recorded is deleted. The membership is kept as 'removed', which every
-- access rule and reminder already treats as not being in the household.

-- household_members still has no update policy (see 0009). This only ever ends
-- the caller's own membership, and hands on ownership if they had it.
create or replace function leave_household(
  target_household_id uuid,
  leave_nobody_behind boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  next_owner uuid;
begin
  -- One at a time, so that the last two can't both leave believing the other
  -- is staying.
  perform 1 from households where id = target_household_id for update;

  -- Not an error: they may be trying again after the first reply was lost.
  if not is_household_member(target_household_id) then
    return;
  end if;

  select hm.user_id into next_owner
    from household_members hm
    where hm.household_id = target_household_id
      and hm.status = 'active'
      and hm.user_id <> auth.uid()
    order by (hm.role = 'owner') desc, hm.created_at, hm.id
    limit 1;

  if next_owner is null then
    -- Nobody could open the records again, so the app has to ask for this.
    if not leave_nobody_behind then
      raise exception 'last caregiver';
    end if;
    -- Or someone could still join a household that everyone else has left.
    delete from household_invites
      where household_id = target_household_id and accepted_at is null;
  end if;

  -- The photo was only added for this household.
  update household_members
    set status = 'removed', photo_path = null
    where household_id = target_household_id and user_id = auth.uid();

  -- Deleting the owner's account deletes the household with it, so ownership
  -- can't stay with someone who has left. It goes to whoever joined first.
  if next_owner is not null then
    update households
      set owner_id = next_owner
      where id = target_household_id and owner_id = auth.uid();
    if found then
      update household_members
        set role = 'owner'
        where household_id = target_household_id and user_id = next_owner;
    end if;
  end if;
end;
$$;

revoke all on function leave_household(uuid, boolean) from public, anon;
grant execute on function leave_household(uuid, boolean) to authenticated;
