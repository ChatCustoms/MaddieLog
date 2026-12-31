-- Reminders for the web app: feeds, medications and appointments, sent as push
-- notifications by the send-reminders function once a minute.
--
-- Safe to apply before or after the app update: without it, Settings says
-- reminders aren't set up yet. Nothing is sent until the function, its keys and
-- the schedule are in place too. See "Web reminders" in README.md.

-- Medication times are stored as clock times. Phones read them in their own
-- time zone, but the server needs to be told which one to use.
alter table households add column time_zone text;

comment on column households.time_zone is
  'IANA name, such as America/New_York. Null until someone turns on web '
  'reminders. Used only to work out when medication reminders are sent.';

-- Any caregiver in the household can do this, as with the feed interval.
create or replace function set_household_time_zone(target_household_id uuid, new_time_zone text)
returns households
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row households;
begin
  if not exists (select 1 from pg_timezone_names where name = new_time_zone) then
    raise exception 'unknown time zone';
  end if;

  update households
    set time_zone = new_time_zone
    where id = target_household_id
      and is_household_member(id)
  returning * into updated_row;

  if not found then
    raise exception 'not a member of this household';
  end if;

  return updated_row;
end;
$$;

revoke all on function set_household_time_zone(uuid, text) from public, anon;
grant execute on function set_household_time_zone(uuid, text) to authenticated;

-- One row per browser that wants reminders. Anyone holding an endpoint and its
-- keys could send to that device, so only its owner can read them.
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The server sends requests to this address, so it has to belong to a known
  -- push service (Chrome and Android, Safari, Firefox, Edge).
  endpoint text not null unique check (
    char_length(endpoint) <= 2048
    and endpoint ~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'
  ),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_key text not null check (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  -- Whether medication and appointment names may show on the lock screen.
  show_details boolean not null default false,
  test_requested_at timestamptz,
  created_at timestamptz not null default now()
);

create index push_subscriptions_user_id_idx on push_subscriptions (user_id);

alter table push_subscriptions enable row level security;

create policy push_subscriptions_select_own on push_subscriptions
  for select using (user_id = auth.uid());

-- Every change goes through the functions below.
revoke all on push_subscriptions from anon, authenticated;
grant select on push_subscriptions to authenticated;

-- A browser keeps its endpoint when someone else signs in, so saving it again
-- moves it to them. Endpoints are long and random: only that browser knows it.
create or replace function save_push_subscription(
  new_endpoint text,
  new_p256dh text,
  new_auth_key text,
  new_show_details boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  insert into push_subscriptions as s (user_id, endpoint, p256dh, auth_key, show_details)
  values (auth.uid(), new_endpoint, new_p256dh, new_auth_key, new_show_details)
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth_key = excluded.auth_key,
        show_details = excluded.show_details,
        -- Kept for the same person, so opening the app can't cancel a reminder
        -- that is about to be sent.
        created_at = case when s.user_id = excluded.user_id then s.created_at else now() end,
        test_requested_at =
          case when s.user_id = excluded.user_id then s.test_requested_at end;

  -- Far more devices than anyone has. Stops one account piling up rows.
  delete from push_subscriptions
    where user_id = auth.uid()
      and id not in (
        select id from push_subscriptions
        where user_id = auth.uid()
        order by created_at desc
        limit 20
      );
end;
$$;

revoke all on function save_push_subscription(text, text, text, boolean) from public, anon;
grant execute on function save_push_subscription(text, text, text, boolean) to authenticated;

create or replace function delete_push_subscription(target_endpoint text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from push_subscriptions where endpoint = target_endpoint and user_id = auth.uid();
$$;

revoke all on function delete_push_subscription(text) from public, anon;
grant execute on function delete_push_subscription(text) to authenticated;

-- A test takes the same route as a real reminder, so it proves the whole path.
create or replace function request_test_reminder(target_endpoint text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update push_subscriptions
    set test_requested_at = now()
    where endpoint = target_endpoint and user_id = auth.uid();

  if not found then
    raise exception 'reminders are not on for this device';
  end if;
end;
$$;

revoke all on function request_test_reminder(text) from public, anon;
grant execute on function request_test_reminder(text) to authenticated;

-- What has been sent to which device, so nothing is sent twice. A row that was
-- claimed but never marked as sent is tried again.
create table reminder_deliveries (
  subscription_id uuid not null references push_subscriptions(id) on delete cascade,
  reminder_key text not null,
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (subscription_id, reminder_key)
);

create index reminder_deliveries_claimed_at_idx on reminder_deliveries (claimed_at);

-- No policies: only the server uses this table.
alter table reminder_deliveries enable row level security;
revoke all on reminder_deliveries from anon, authenticated;

-- Matches how the app turns a clock time into a moment (getSlotTimestamp), so a
-- logged dose is recognized. When clocks go back, a time happens twice: the app
-- uses the first one and Postgres the second.
create or replace function dose_slot_at(slot_day date, slot_time time, slot_time_zone text)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select case
    when (slot - interval '1 hour') at time zone slot_time_zone = slot_day + slot_time
      then slot - interval '1 hour'
    else slot
  end
  from (select (slot_day + slot_time) at time zone slot_time_zone as slot) s;
$$;

revoke all on function dose_slot_at(date, time, text) from public, anon, authenticated;

-- Everything due now that hasn't been sent yet, one row per notification. Doses
-- due at the same time are combined.
--
-- A late feed or medication reminder is still worth having, so they are sent for
-- up to an hour. Appointment reminders go out an hour ahead, the same as in the
-- iPhone and Android apps.
create or replace function claim_due_reminders()
returns table (
  subscription_id uuid,
  endpoint text,
  p256dh text,
  auth_key text,
  kind text,
  due_at timestamptz,
  expires_at timestamptz,
  reminder_keys text[],
  item_names text[]
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  -- Long after any reminder could still be due.
  delete from reminder_deliveries d where d.claimed_at < now() - interval '2 days';

  return query
  with due as (
    select
      cr.household_id,
      null::uuid as only_subscription_id,
      'feed' as kind,
      'feed:' || cr.id as subject,
      f.due_at,
      f.due_at as notify_at,
      f.due_at + interval '1 hour' as expires_at,
      null::text as item_name
    from care_recipients cr
    cross join lateral (
      select feeds.fed_at + make_interval(mins => cr.feed_interval_minutes) as due_at
      from feeds
      where feeds.care_recipient_id = cr.id and feeds.removed_at is null
      order by feeds.fed_at desc
      limit 1
    ) f

    union all

    select
      cr.household_id, null, 'medication', 'medication:' || m.id,
      slot.due_at, slot.due_at, slot.due_at + interval '1 hour', m.name
    from medications m
    join care_recipients cr on cr.id = m.care_recipient_id
    join households h on h.id = cr.household_id
    cross join lateral unnest(m.schedule_times) as t(slot_time)
    -- Yesterday too, for a dose due just before midnight.
    cross join lateral (
      select dose_slot_at((now() at time zone h.time_zone)::date - days_ago, t.slot_time, h.time_zone)
        as due_at
      from generate_series(0, 1) as days_ago
    ) slot
    where h.time_zone is not null
      and not m.is_prn
      and m.deactivated_at is null
      and slot.due_at >= m.created_at
      and not exists (
        select 1 from medication_events e
        where e.medication_id = m.id
          and e.scheduled_for = slot.due_at
          and e.removed_at is null
      )

    union all

    select
      cr.household_id, null, 'appointment', 'appointment:' || a.id,
      a.scheduled_at, a.scheduled_at - interval '1 hour', a.scheduled_at, a.title
    from appointments a
    join care_recipients cr on cr.id = a.care_recipient_id
    where a.status = 'scheduled'

    union all

    select
      hm.household_id, s.id, 'test', 'test',
      s.test_requested_at, s.test_requested_at, s.test_requested_at + interval '10 minutes', null
    from push_subscriptions s
    join household_members hm on hm.user_id = s.user_id and hm.status = 'active'
    where s.test_requested_at is not null
  ),
  -- "distinct" because the same time can be entered twice for a medication.
  wanted as (
    select distinct
      s.id as subscription_id, s.endpoint, s.p256dh, s.auth_key, s.show_details,
      due.kind, due.due_at, due.expires_at, due.item_name,
      due.subject || ':' || extract(epoch from due.due_at)::bigint as reminder_key
    from due
    join household_members hm on hm.household_id = due.household_id and hm.status = 'active'
    join push_subscriptions s on s.user_id = hm.user_id
    where now() >= due.notify_at
      and now() < due.expires_at
      and (due.only_subscription_id is null or due.only_subscription_id = s.id)
      -- Turning reminders on shouldn't alert about what was already overdue.
      and (due.kind in ('appointment', 'test') or due.due_at >= s.created_at)
  ),
  claimed as (
    insert into reminder_deliveries as d (subscription_id, reminder_key)
    select distinct wanted.subscription_id, wanted.reminder_key from wanted
    on conflict (subscription_id, reminder_key) do update
      set claimed_at = now()
      where d.sent_at is null and d.claimed_at < now() - interval '90 seconds'
    returning d.subscription_id, d.reminder_key
  )
  select
    w.subscription_id, w.endpoint, w.p256dh, w.auth_key, w.kind, w.due_at,
    max(w.expires_at),
    array_agg(w.reminder_key order by w.reminder_key),
    -- Names leave the database only for devices that asked for them.
    coalesce(
      array_agg(w.item_name order by w.item_name)
        filter (where w.show_details and w.item_name is not null),
      '{}'
    )
  from wanted w
  join claimed c on c.subscription_id = w.subscription_id and c.reminder_key = w.reminder_key
  -- Appointments stay separate even when two start together.
  group by w.subscription_id, w.endpoint, w.p256dh, w.auth_key, w.kind, w.due_at,
    case when w.kind = 'appointment' then w.reminder_key end;
end;
$$;

-- sent: [{"subscription_id": "...", "reminder_keys": ["..."]}]
-- gone: subscriptions the push service says no longer exist.
create or replace function record_reminder_results(sent jsonb, gone uuid[])
returns void
language sql
security definer
set search_path = public
as $$
  update reminder_deliveries d
    set sent_at = now()
    from jsonb_array_elements(sent) as r
    where d.subscription_id = (r ->> 'subscription_id')::uuid
      and (r -> 'reminder_keys') ? d.reminder_key;

  delete from push_subscriptions where id = any (gone);
$$;

-- These read every household, so only the server may call them. Supabase grants
-- new functions to signed-in and signed-out users unless told otherwise.
revoke all on function claim_due_reminders() from public, anon, authenticated;
revoke all on function record_reminder_results(jsonb, uuid[]) from public, anon, authenticated;
grant execute on function claim_due_reminders() to service_role;
grant execute on function record_reminder_results(jsonb, uuid[]) to service_role;
