-- Lets caregivers correct or remove the care recipient's date of birth, which
-- until now could only be entered during setup.
--
-- Apply this BEFORE releasing the app update: without it, saving a date in
-- Settings shows an error. Nothing else is affected.

-- Any caregiver in the household can do this, as with the name. Null removes
-- the date.
create or replace function set_care_recipient_date_of_birth(
  target_care_recipient_id uuid,
  new_date_of_birth date
)
returns care_recipients
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row care_recipients;
begin
  -- A day of slack, because it can already be tomorrow where the caregiver is.
  if new_date_of_birth < date '1900-01-01' or new_date_of_birth > current_date + 1 then
    raise exception 'date of birth is out of range';
  end if;

  update care_recipients
    set date_of_birth = new_date_of_birth
    where id = target_care_recipient_id
      and is_household_member(household_id)
  returning * into updated_row;

  if not found then
    raise exception 'care recipient not found';
  end if;

  return updated_row;
end;
$$;

revoke all on function set_care_recipient_date_of_birth(uuid, date) from public, anon;
grant execute on function set_care_recipient_date_of_birth(uuid, date) to authenticated;
