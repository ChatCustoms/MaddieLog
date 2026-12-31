-- Lets the owner of a household remove another caregiver.
--
-- Safe to apply before or after the app update. Without it, trying to remove
-- someone shows an error and changes nothing. Cancelling an invitation needs no
-- change here: 0003 already lets any caregiver in the household do it.
--
-- Nothing recorded is deleted. As when leaving (0015), the membership is kept
-- as 'removed', which every access rule and reminder already respects.

create or replace function remove_caregiver(target_household_id uuid, target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Ownership can change hands when someone leaves, so wait for that first.
  perform 1 from households where id = target_household_id for update;

  -- Only the owner, or any caregiver could shut out everyone else.
  if not is_household_member(target_household_id) or not exists (
    select 1 from households where id = target_household_id and owner_id = auth.uid()
  ) then
    raise exception 'not the owner of this household';
  end if;
  -- leave_household hands on ownership and warns the last caregiver.
  if target_user_id = auth.uid() then
    raise exception 'use leave_household instead';
  end if;

  -- The photo was only added for this household.
  update household_members
    set status = 'removed', photo_path = null
    where household_id = target_household_id
      and user_id = target_user_id
      and status = 'active';

  -- Or they could have invited another address of their own to come back with.
  delete from household_invites
    where household_id = target_household_id
      and invited_by = target_user_id
      and accepted_at is null;
end;
$$;

revoke all on function remove_caregiver(uuid, uuid) from public, anon;
grant execute on function remove_caregiver(uuid, uuid) to authenticated;
