# Known Limitations

This document records intentional MVP limitations — problems that are understood,
accepted for now, and documented rather than prematurely solved.

---

## Notification Synchronization

**What the limitation is:**
Local scheduled notifications are managed on each device individually. When
Caregiver A logs a feed, Caregiver B's device learns of the update via Supabase
Realtime (Milestone 5, if the app is running and foregrounded/backgrounded) or
on next app launch/resume (if the app was terminated, or Realtime is
unreachable — e.g. a dropped/never-reconnected websocket).

If Caregiver B's app is fully terminated when the feed is logged, Caregiver B's
device will retain its previously scheduled local notification until the app is
opened and synchronizes with the database.

**Why it is acceptable for MVP:**
- For a family caregiving context, caregivers open the app frequently.
- On every app launch or resume, the app re-syncs with Supabase and reconciles
  all local notifications against current database state.
- The database is always the authoritative source of truth. No local notification
  state is ever trusted over the database.
- The window of inconsistency is short in normal use.

**Future path if this becomes a real problem:**
Silent push notifications (background APNs/FCM) can wake a terminated app to
reschedule notifications. This requires an Apple Developer account and adds
infrastructure complexity. Evaluate only if the MVP limitation causes real
caregiving issues in practice.

**Additional MVP notes (Milestone 4):**
- If a caregiver denies the notification permission prompt, feed logging
  still works normally — no notification is ever scheduled, and there is no
  in-app indicator that permission was denied. The OS-level Settings app is
  the only way to re-enable it, and doing so takes effect the next time the
  app reconciles (launch or resume).
- On Android, a device reboot clears all pending `AlarmManager`-backed
  scheduled notifications. If a reboot happens while a notification is
  pending and the app isn't reopened before the feed becomes due, that
  notification is silently lost. Reconciliation on the next app open
  correctly reschedules going forward. iOS does not have this issue — its
  notification triggers persist across reboots.

---

## iOS Home Screen Widget (Milestone 12)

**What is implemented:**
A `systemLarge`-only Home Screen widget (`targets/widget/`, built with
`@bacons/apple-targets` — hand-written Swift/SwiftUI, not the newer alpha
`expo-widgets`) showing feed status, medication status, and three buttons
(Log Feed / Log Medication / Log Diaper). All three buttons deep-link to
`careapp://today` — none of them log anything without the app coming to
the foreground first, and none of them differentiate by section. The
widget never calls Supabase directly: the main app computes a
pre-computed timeline of upcoming status transitions (reusing
`getFeedStatus`'s and `computeTodaysDoseSlots`'s exact threshold logic)
and writes it to a shared App Group (`group.com.stephanochatham.careapp`)
via `src/features/notifications/use-sync-widget-storage.ts`; the widget
only reads that.

**What is NOT implemented:**
- No Live Activity (Lock Screen / Dynamic Island) — a meaningfully larger
  second system (ActivityKit start/update/end lifecycle), deferred to a
  future milestone.
- No Android widget yet — Milestone 13.
- No `systemSmall`/`systemMedium` size variants — only the largest size,
  since two status lines plus three buttons doesn't fit smaller families.
- No true no-launch interactive buttons (iOS 17 AppIntents). That would
  require duplicating Supabase auth-token access and a network write
  inside the widget extension process — a new security surface with zero
  precedent in this codebase. Tapping a button opens the app instead.

**Build/signing caveat:**
Development so far is Simulator-only (`expo run:ios`, no device, no EAS).
App Groups provision automatically there; real-device testing will need
the group id registered under an actual Apple Developer Team ID.

**Future path:**
Add a Live Activity once the Home Screen widget is proven stable in
practice; revisit `expo-widgets` once it's out of alpha if it would
meaningfully reduce the amount of hand-written Swift this app carries.

---

## Android Home Screen Widget (Milestone 13)

**What is implemented:**
A fixed-size Home Screen widget (`modules/expo-widget-module/`, a local
Expo Module — no config-plugin tool equivalent to `@bacons/apple-targets`
exists for Android) built with Jetpack Glance, showing the same content as
the iOS widget: feed status, medication status, and three
`careapp://today` deep-link buttons. The widget reads a JSON payload from
a single-key `Preferences DataStore`, written by the same
`src/features/notifications/use-sync-widget-storage.ts` hook that drives
the iOS widget — `src/features/widget/native-storage.{ios,android}.ts`
splits the actual write call per platform, but the payload shape and the
data it's derived from (`src/features/widget/logic.ts`) are identical
across both.

**What is NOT implemented / the key platform difference from iOS:**
Jetpack Glance has no equivalent to WidgetKit's precomputed `Timeline` —
an iOS widget can be handed a set of future dated entries and the OS
walks through them with zero further app involvement; a Glance widget
only ever renders its *current* state and must be told to re-render.
Three layers cover this:
- A 30-minute periodic update (`updatePeriodMillis`, the OS-enforced
  minimum) as the reliability floor.
- An immediate re-render on every payload write (covers the common case:
  app foregrounded, a Realtime event arrives).
- A single `WorkManager` one-off request, scheduled by the native module
  itself (not JS) for the next real status transition, replaced on every
  new payload write.

No `SCHEDULE_EXACT_ALARM` permission is used (gated behind a user-granted
permission on API 33+, not auto-granted outside the alarm/clock app
category) and no `AlarmManager` exact scheduling — `WorkManager` degrades
gracefully to the 30-minute floor if the OS defers it under Doze/App
Standby. **Worst case, the Android widget can show a status up to ~30
minutes stale**; iOS's `Timeline` mechanism has no equivalent gap. Also:
- Resizable (`resizeMode="horizontal|vertical"`), unlike iOS's
  `systemLarge`-only scope. Two layouts are declared via Glance's
  `SizeMode.Responsive`: a compact size (feed status only — the single
  highest-priority signal) and the original full layout (feed + medication
  status, three buttons). The OS picks whichever declared size best fits
  the widget's actual on-screen dimensions; no app-process involvement
  needed on resize.
- Same "no auto-log" button philosophy as iOS: tapping a button opens the
  app rather than writing directly from the widget process, to avoid
  duplicating Supabase auth-token access outside the main app.

**Future path:**
If the ~30-minute worst-case staleness proves to be a real problem in
practice, consider requesting `SCHEDULE_EXACT_ALARM` (with its user-facing
permission prompt) for tighter precision — deferred for now since the
`WorkManager` middle ground covers the common cases without it.

---

## Web App (PWA)

**What the limitation is:**
- **Reminders are a nudge, not an alarm.** They pass through the browser maker's
  push service, so they can be late or missed when a device is offline, silenced
  or low on power. On a computer, most browsers must be running. A feed or
  medication reminder that couldn't be sent within an hour is dropped.
- **Reminders are per browser, and separate from the iPhone and Android apps.** A
  phone with both gets each one twice.
- **Medication reminders use one time zone per household**
  (`households.time_zone`), but screens and logged doses still use the device's.
  A dose logged on a device in another time zone doesn't cancel the reminder.
- **Signing in again may be needed to stop them.** Signing out stops reminders on
  that browser. If a session ends any other way they continue, without names
  unless those were turned on, until someone signs in there or blocks them.
- **No widgets.** Browsers have no equivalent.
- **No offline use.** The service worker (`public/sw.js`) only shows a "You're
  offline" page. It stores no app code or care data, so nothing private is left
  in a cache and new deploys show up on the next load.
- **Weaker session storage.** Browsers have no Keychain/Keystore, so the session
  is kept in `localStorage`, where any script running on the site could read it.
  Avoid adding third-party scripts, and sign out on shared computers. If the
  browser blocks storage, sign-in lasts only until the page is closed.
- **Installing varies by browser.** iPhone has no install prompt (Share → Add to
  Home Screen), and some desktop browsers, such as Firefox, may not offer
  installation. The app still works there in a normal tab.
- **Sharing a summary** uses the browser's share sheet, or copies the text to the
  clipboard where there isn't one.

**Why it is acceptable for MVP:**
The web app is for viewing and logging care from a link without installing a
native build. Settings says what reminders can't promise.

**Future path:**
The server already works out what is due for the web app's reminders. It could
send to the iPhone and Android apps too, which would also solve "Notification
Synchronization" above.

---

## Stale Records and Caregiver Names

- A feed more than 24 hours past due is shown as "No recent feeds recorded"
  instead of an overdue alert (`FEED_STALE_OVERDUE_MINUTES`). The schedule
  itself is unchanged.
- Widgets only know what the app told them when it was last open. A day after a
  feed was due they say "No recent feeds. Open to check.", and from midnight
  "Open to check medications", because another caregiver may have logged
  something since.
- Caregivers add their own name in Settings (`household_members.display_name`,
  from `0009_names.sql`). Until they do, records are credited with the part of
  their email before the @, or "another caregiver" when the person joined since
  the list was loaded.
- A name changed on one device reaches others when the app is reopened or
  brought back to the front, not instantly.
- Any caregiver can change the care recipient's name and date of birth. There is
  no record of who changed them.

---

## Appearance Settings Stay on One Device

**What the limitation is:**
Brightness, appearance style (Neutral, Masculine, Feminine) and colors are saved
on the device, not the account. Someone who uses a phone and a browser sets each
one separately, and clearing browser data resets them. Home screen widgets
pick up the colors, but not the style's shapes or typeface.

**Why it is acceptable for the MVP:**
The app has no per-user profile table. Saving locally needs no migration, works
offline, applies before sign-in, and never exposes one caregiver's choice to
another.

**What would change it:**
A per-user profile table (or Supabase auth user metadata) that syncs the
preference, with the device copy kept as the value used at startup.

---

## Offline Support

**What the limitation is:**
The MVP does not include a full offline-first synchronization engine. Care events
require an active network connection to be saved to the database.

**What IS handled:**
- The UI disables submission while saving and does not report success until the
  database confirms the write.
- If a save fails due to connectivity, the user is shown a clear, calm error and
  the form is not cleared so they can retry.
- No care event is silently lost: if the save fails, the user knows.

**What is NOT handled:**
- Queuing care events for later sync while offline.
- Conflict resolution between events logged offline by multiple caregivers.

**Why it is acceptable for MVP:**
Most home caregiving environments have reliable Wi-Fi. The caregiver is immediately
told if a save fails. Data is never silently lost.

**Future path:**
If offline logging becomes a real need (travel, poor connectivity), evaluate a
local queue (e.g., a device-side SQLite store via `expo-sqlite`) that syncs when
connectivity returns. Design this as an additive layer over the existing
architecture rather than a rewrite.

---

## Correcting Logged Records

**What works:**
Whoever logged a feed, diaper change, or dose can edit or remove it, from Today
(the latest one) or Timeline (any of them). Edited records say "Edited".
Requires `supabase/migrations/0008_correct_logged_records.sql`.

**What the limitations are:**
- Only the person who logged a record can correct it, enforced by row-level
  security. Another caregiver who spots a mistake has to ask them.
- A scheduled dose can be switched between Given and Skipped, or removed, but its
  time can't be changed. Records are matched to dose slots by day, so moving one
  could make a dose that was given look unrecorded.
- Removing hides the record (`removed_at`) rather than deleting it. There is no
  screen to view or restore removed records, and the original values of an
  edited record are not kept.
- App versions from before this feature still show removed records.

`medication_events` still has no unique constraint on `(medication_id,
scheduled_for)`: if a slot has several records, the most recently created one
that hasn't been removed counts (see `computeTodaysDoseSlots`).

**Release order:**
Apply the migration before releasing the app code. Without the new columns, care
records fail to load. Pushing to `main` releases the web app.

---

## Medication Tracking (Milestone 7)

**What the limitation is:**
- Removing a medication is a soft delete (`deactivated_at` set, row never
  physically deleted) so historical `medication_events` stay intact for
  care history — there is no true "delete forever" action.
- Scheduled dose times (`schedule_times`) have no date/timezone component;
  "today's" doses are computed from the *viewing device's* local calendar
  day. This is correct for the common case (caregivers colocated with the
  care recipient) but means a caregiver traveling in a different timezone
  from the child will see dose times shifted to their own local clock.
- In the iPhone and Android apps, missed-dose detection and medication
  reminders both require the app to be opened or resumed on some device. Only
  the web app's reminders come from the server. This is the same architecture and the same caveat as feed-overdue
  detection (see "Notification Synchronization" above), extended to
  medications.
- **"Not recorded" is not "missed".** Nothing in the database says a dose was
  missed. When no one logs a dose within 30 minutes of its time, screens and
  widgets say "not recorded", because it may have been given without being
  logged. (The code and widget payload still use the key `missed`.) Doses from
  before a medication was added or after it was removed aren't counted.
- The time on a dose is when it was *logged*. There is no way to enter a
  different time for one that was given earlier.
- Editing a medication's `schedule_times` is not versioned — Today always
  reflects the *current* schedule. If a time is removed after a dose for
  it was already logged today, that logged event stays in
  `medication_events` but simply stops rendering as a slot going forward.

**Why it is acceptable for MVP:**
All of the above match this app's existing architecture and conventions
(client-driven reconciliation, no server-side jobs, device-local time
semantics) rather than introducing a new class of limitation.

**Future path:**
Store a timezone on `care_recipients` and convert schedule times against
it if cross-timezone caregiving becomes a real, reported need.

---

## Appointment Reminders (Milestone 11)

**What the limitation is:**
- Appointment reminders are only scheduled for appointments within a
  14-day lookahead window (`fetchUpcomingAppointmentsForReminders`), not
  every future appointment. iOS caps pending local notifications at 64
  system-wide, and unlike medication doses (naturally bounded to "today"),
  appointments have no natural bound — a household pre-booking months of
  visits could otherwise crowd out feed/medication reminders. A far-future
  appointment gets its reminder scheduled once it enters the 14-day
  window on a later reconcile pass (app open/resume/realtime event), not
  the moment it's created.
- If an appointment is booked (or reconciliation happens to run) inside
  its own reminder lead time (60 minutes before `scheduled_at`), the
  reminder fires almost immediately rather than at the "natural" lead
  time, and rather than being silently dropped.
- There is no hard delete for appointments — cancelling sets
  `status = 'cancelled'`, the same row-preserving pattern as
  `medications.deactivated_at`, so appointment history (including
  cancellations) stays intact.

**Why it is acceptable for MVP:**
The 14-day window matches the architecture's existing device-driven
reconciliation (see "Notification Synchronization" above) rather than
introducing a server-side scheduling job, and a 60-minute lead time isn't
actionable for something months out regardless.

**Future path:**
If a household routinely books appointments far enough out that the
lookahead window causes missed reminders in practice, widen the window or
move reminder scheduling server-side (silent push, per the "Notification
Synchronization" future path).

---

## Caring for More Than One Person

- Someone can look after several people, in one household or several, and switch
  between them on Today or in Settings. Every screen shows one person at a time.
  Screens inside `(app)` must be wrapped in `perPerson`, so that nothing carries
  over from one person to the next.
- Everyone in a household can see every person in it. Keeping someone's records
  separate means giving them their own household.
- The device remembers who was selected. It isn't shared between devices.
- Reminders cover everyone, whoever is selected, and say who they are for. The
  Home Screen widget shows only the person last selected in the app.
- Someone can leave a household in Settings. Its records are kept, but once the
  last caregiver has left, nobody can open them in the app again.
- What someone logged before leaving or being removed keeps their name
  (`0018_former_caregivers.sql`), but can no longer be corrected, because only
  the person who logged it could.
- After leaving their only household, someone's Home Screen widget keeps showing
  what it last had until they are caring for someone in the app again.
- Someone who is removed loses access at once, but what is already on their
  screen stays until they reopen the app or bring it back to the front. The same
  goes for reminders the iPhone and Android apps have already scheduled.
- There is no way yet to remove a person, or move them to another household.
- Someone who already has a household is asked before joining another by
  invitation. It appears on Today and in Settings when the app is opened or
  brought back to the front.

---

## Caregiver Invitation

**What the limitation is:**
The invitation flow is invite-by-email only (Milestone 5). The household
owner enters an email; if that email has no account yet, the invite waits
(expires after 7 days) until they sign up or sign in. No email is sent. Someone
with no household is joined automatically; anyone else can join or decline
(`0016_join_second_household.sql`). Either way they get a fixed `caregiver`
role. There is no invitation link, QR code, in-app invite code, or role picker.

**Why it is acceptable for MVP:**
A role choice would add real complexity for a need that hasn't come up yet.
Any caregiver can cancel an invitation in Settings. Only the household's owner
can remove another caregiver, and ownership can't be handed over except by
leaving.

**Future path:**
Add shareable invite links if the email-only flow causes friction in
practice. Add role differentiation (admin/viewer) if a real need emerges.

---

*This document is a living record. Add new entries when intentional limitations
are introduced. Remove or update entries when limitations are resolved.*
