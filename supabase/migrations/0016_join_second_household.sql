-- Lets someone who already has a household join another one by invitation, or
-- decline the invitation.
--
-- Safe to apply before or after the app update. Without it, the app doesn't
-- show invitations to someone who already has a household.

-- What someone needs to know before they decide. They can't read the household
-- itself until they join, so this gives away only its name and who invited
-- them, and only for invitations to the caller's own email address.
create or replace function list_my_invites()
returns table (id uuid, household_name text, invited_by text)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, h.name, coalesce(hm.display_name, u.email::text)
  from household_invites i
  join households h on h.id = i.household_id
  join auth.users u on u.id = i.invited_by
  left join household_members hm
    on hm.household_id = i.household_id and hm.user_id = i.invited_by
  where i.email = lower(auth.jwt() ->> 'email')
    and i.accepted_at is null
    and i.expires_at > now()
    and not is_household_member(i.household_id)
  order by i.created_at;
$$;

revoke all on function list_my_invites() from public, anon;
grant execute on function list_my_invites() to authenticated;

-- Members can already delete their household's invitations. This is for the
-- person who was invited. It succeeds even if the invitation is already gone.
create or replace function decline_household_invite(target_invite_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from household_invites
  where id = target_invite_id
    and accepted_at is null
    and email = lower(auth.jwt() ->> 'email');
$$;

revoke all on function decline_household_invite(uuid) from public, anon;
grant execute on function decline_household_invite(uuid) to authenticated;

-- As in 0003, except that already having a household is no longer refused.
create or replace function accept_household_invite(target_invite_id uuid)
returns household_members
language plpgsql
security definer
set search_path = public
as $$
declare
  invite household_invites;
  membership household_members;
begin
  -- The household first, like leave_household, so that nobody can join while
  -- the last caregiver is leaving.
  perform 1 from households
    where id = (select household_id from household_invites where id = target_invite_id)
    for update;

  select * into invite
  from household_invites
  where id = target_invite_id
  for update;

  if invite is null then
    raise exception 'invite not found';
  end if;
  if invite.email is distinct from lower(auth.jwt() ->> 'email') then
    raise exception 'not authorized to accept this invite';
  end if;

  -- Already in it, perhaps because the first reply was lost. Joining again
  -- would turn an owner into a caregiver.
  select * into membership
  from household_members
  where household_id = invite.household_id and user_id = auth.uid() and status = 'active';

  if not found then
    if invite.accepted_at is not null then
      raise exception 'invite already accepted';
    end if;
    if invite.expires_at < now() then
      raise exception 'invite has expired';
    end if;

    -- Starts with the name they use elsewhere. A photo stays with the household
    -- it was added for.
    insert into household_members (household_id, user_id, role, status, display_name)
    values (
      invite.household_id, auth.uid(), 'caregiver', 'active',
      (select hm.display_name from household_members hm
        where hm.user_id = auth.uid() and hm.status = 'active' and hm.display_name is not null
        order by hm.created_at limit 1)
    )
    on conflict (household_id, user_id) do update
      set status = 'active', role = 'caregiver',
        display_name = coalesce(household_members.display_name, excluded.display_name)
    returning * into membership;
  end if;

  update household_invites
    set accepted_at = now()
    where id = target_invite_id and accepted_at is null;

  return membership;
end;
$$;

revoke all on function accept_household_invite(uuid) from public, anon;
grant execute on function accept_household_invite(uuid) to authenticated;

-- As in 0003, but an invitation that has run out no longer stops the same
-- person from being invited again.
create or replace function prevent_duplicate_caregiver_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1
    from household_members hm
    join auth.users u on u.id = hm.user_id
    where hm.household_id = new.household_id
      and hm.status = 'active'
      and lower(u.email) = new.email
  ) then
    raise exception 'this person is already a caregiver in this household';
  end if;

  -- Only for a member: this runs before the row policy has been checked.
  if is_household_member(new.household_id) then
    delete from household_invites
      where household_id = new.household_id
        and email = new.email
        and accepted_at is null
        and expires_at < now();
  end if;
  return new;
end;
$$;
