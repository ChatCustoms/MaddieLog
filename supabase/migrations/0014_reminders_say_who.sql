-- Reminders say who they are for, when the caregiver looks after more than one
-- person. Otherwise "Feed due" could be about any of them.
--
-- Safe to apply before or after the app update. Afterwards, deploy the new
-- supabase/functions/send-reminders/index.ts too: until then, reminders keep
-- arriving without the name.

-- A function's result columns can't be changed in place, so it is dropped and
-- recreated together with its permissions. Only the person's name is new.
drop function claim_due_reminders();

-- Everything due now that hasn't been sent yet, one row per notification. One
-- person's doses due at the same time are combined.
--
-- A late feed or medication reminder is still worth having, so they are sent for
-- up to an hour. Appointment reminders go out an hour ahead, the same as in the
-- iPhone and Android apps.
create function claim_due_reminders()
returns table (
  subscription_id uuid,
  endpoint text,
  p256dh text,
  auth_key text,
  kind text,
  due_at timestamptz,
  expires_at timestamptz,
  reminder_keys text[],
  item_names text[],
  person_name text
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
      cr.id as person_id,
      cr.name as person_name,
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
      cr.household_id, cr.id, cr.name, null, 'medication', 'medication:' || m.id,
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
      cr.household_id, cr.id, cr.name, null, 'appointment', 'appointment:' || a.id,
      a.scheduled_at, a.scheduled_at - interval '1 hour', a.scheduled_at, a.title
    from appointments a
    join care_recipients cr on cr.id = a.care_recipient_id
    where a.status = 'scheduled'

    union all

    select
      hm.household_id, null, null, s.id, 'test', 'test',
      s.test_requested_at, s.test_requested_at, s.test_requested_at + interval '10 minutes', null
    from push_subscriptions s
    join household_members hm on hm.user_id = s.user_id and hm.status = 'active'
    where s.test_requested_at is not null
  ),
  -- Only someone who looks after several people needs telling who it is about.
  looks_after as (
    select hm.user_id, count(*) as people
    from household_members hm
    join care_recipients cr on cr.household_id = hm.household_id
    where hm.status = 'active'
    group by hm.user_id
  ),
  -- "distinct" because the same time can be entered twice for a medication.
  wanted as (
    select distinct
      s.id as subscription_id, s.endpoint, s.p256dh, s.auth_key, s.show_details,
      due.kind, due.due_at, due.expires_at, due.item_name,
      due.person_id, case when looks_after.people > 1 then due.person_name end as person_name,
      due.subject || ':' || extract(epoch from due.due_at)::bigint as reminder_key
    from due
    join household_members hm on hm.household_id = due.household_id and hm.status = 'active'
    join push_subscriptions s on s.user_id = hm.user_id
    left join looks_after on looks_after.user_id = s.user_id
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
    ),
    w.person_name
  from wanted w
  join claimed c on c.subscription_id = w.subscription_id and c.reminder_key = w.reminder_key
  -- Appointments stay separate even when two start together.
  group by w.subscription_id, w.endpoint, w.p256dh, w.auth_key, w.kind, w.due_at,
    w.person_id, w.person_name,
    case when w.kind = 'appointment' then w.reminder_key end;
end;
$$;

revoke all on function claim_due_reminders() from public, anon, authenticated;
grant execute on function claim_due_reminders() to service_role;
