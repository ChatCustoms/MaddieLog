import {
  FEED_DUE_SOON_MINUTES,
  FEED_OVERDUE_GRACE_MINUTES,
  FEED_STALE_OVERDUE_MINUTES,
} from '@/constants/feeding';
import { ThemeTokens } from '@/constants/theme';
import { getFeedStatus, isFeedRecordStale } from '@/features/feeds/logic';
import { Medication, MedicationEvent } from '@/features/medications/api';
import { computeTodaysDoseSlots, MISSED_GRACE_PERIOD_MINUTES } from '@/features/medications/logic';
import { startOfDay } from '@/lib/dates/format';
import { FeedStatus } from '@/types';

export const WIDGET_PAYLOAD_VERSION = 1;

// 'stale' means the widget can no longer say anything useful until the app is
// opened. A widget only knows what the app last told it, so another caregiver
// may well have logged something since: it asks people to check, rather than
// raising an alarm or saying that all is well.
export type WidgetFeedEntry = { status: FeedStatus | 'stale'; validFrom: string };
export type WidgetMedicationEntry = {
  status: 'upcoming' | 'due' | 'missed' | 'stale';
  validFrom: string;
  /** Empty when stale. */
  medicationName: string;
};

// Just the tokens a widget actually renders with — a widget process never
// needs the full ThemeTokens set (borders, selection states, every
// category accent). Field names match ThemeTokens verbatim so this is
// obviously "a subset of the real theme," not a bespoke color scheme that
// could drift from what the app itself looks like.
export type WidgetThemeColors = Pick<
  ThemeTokens,
  | 'background'
  | 'text'
  | 'textSecondary'
  | 'backgroundElement'
  | 'statusWarning'
  | 'statusUrgent'
  | 'statusCritical'
>;

function pickWidgetTheme(theme: ThemeTokens): WidgetThemeColors {
  return {
    background: theme.background,
    text: theme.text,
    textSecondary: theme.textSecondary,
    backgroundElement: theme.backgroundElement,
    statusWarning: theme.statusWarning,
    statusUrgent: theme.statusUrgent,
    statusCritical: theme.statusCritical,
  };
}

export type WidgetPayload = {
  version: typeof WIDGET_PAYLOAD_VERSION;
  careRecipientName: string;
  feedEntries: WidgetFeedEntry[];
  medicationEntries: WidgetMedicationEntry[];
  theme: WidgetThemeColors;
};

// The canonical transition timestamps derived from nextFeedAt alone —
// mirrors getFeedStatus's exact threshold logic so the widget never
// duplicates this math in Swift. Including the current-status entry (valid
// from `now`) alongside already-past thresholds is deliberate, not
// redundant: WidgetKit always shows whichever entry's date has most
// recently passed, so a past-dated threshold is harmless.
export function computeFeedWidgetEntries(nextFeedAt: Date | null, now: Date): WidgetFeedEntry[] {
  if (!nextFeedAt) return [];

  const dueSoonAt = new Date(nextFeedAt.getTime() - FEED_DUE_SOON_MINUTES * 60_000);
  const overdueAt = new Date(nextFeedAt.getTime() + FEED_OVERDUE_GRACE_MINUTES * 60_000);
  const staleAt = new Date(nextFeedAt.getTime() + FEED_STALE_OVERDUE_MINUTES * 60_000);
  const currentStatus = isFeedRecordStale(nextFeedAt, now)
    ? 'stale'
    : (getFeedStatus(nextFeedAt, now) as FeedStatus);

  const entries: WidgetFeedEntry[] = [
    { status: currentStatus, validFrom: now.toISOString() },
    { status: 'due_soon', validFrom: dueSoonAt.toISOString() },
    { status: 'due', validFrom: nextFeedAt.toISOString() },
    { status: 'overdue', validFrom: overdueAt.toISOString() },
    { status: 'stale', validFrom: staleAt.toISOString() },
  ];

  return entries.sort((a, b) => a.validFrom.localeCompare(b.validFrom));
}

// Collects every currently-unresolved dose slot (not just the soonest)
// across all scheduled medications, emitting each one's due/missed
// transition entries — a widget built from only the soonest slot would go
// stale the moment that slot resolves if a second medication's dose comes
// due later the same day with no new Supabase event to trigger a resync.
//
// The doses are today's, so at midnight they stop applying. Without the last
// entry, a widget would go on saying "No medications due" the next day.
export function computeMedicationWidgetEntries(
  scheduledMedications: Medication[],
  medicationEvents: MedicationEvent[],
  now: Date
): WidgetMedicationEntry[] {
  if (scheduledMedications.length === 0) return [];

  const nextMidnight = startOfDay(now);
  nextMidnight.setDate(nextMidnight.getDate() + 1);
  const staleEntry: WidgetMedicationEntry = {
    status: 'stale',
    validFrom: nextMidnight.toISOString(),
    medicationName: '',
  };

  const unresolvedSlots = scheduledMedications.flatMap((medication) =>
    computeTodaysDoseSlots<MedicationEvent>(medication, medicationEvents, now)
      .filter((slot) => slot.status !== 'given' && slot.status !== 'skipped')
      .map((slot) => ({ medication, slot }))
  );

  if (unresolvedSlots.length === 0) return [staleEntry];

  const soonest = unresolvedSlots.reduce((a, b) =>
    a.slot.scheduledFor.getTime() <= b.slot.scheduledFor.getTime() ? a : b
  );

  const currentEntry: WidgetMedicationEntry = {
    status: soonest.slot.status as 'upcoming' | 'due' | 'missed',
    validFrom: now.toISOString(),
    medicationName: soonest.medication.name,
  };

  const transitionEntries: WidgetMedicationEntry[] = unresolvedSlots.flatMap(
    ({ medication, slot }) => [
      {
        status: 'due' as const,
        validFrom: slot.scheduledFor.toISOString(),
        medicationName: medication.name,
      },
      {
        status: 'missed' as const,
        validFrom: new Date(
          slot.scheduledFor.getTime() + MISSED_GRACE_PERIOD_MINUTES * 60_000
        ).toISOString(),
        medicationName: medication.name,
      },
    ]
  );

  // A dose late in the evening turns "missed" after midnight, which would
  // replace the stale entry again.
  const todaysEntries = transitionEntries.filter((entry) => entry.validFrom < staleEntry.validFrom);

  return [currentEntry, ...todaysEntries, staleEntry].sort((a, b) =>
    a.validFrom.localeCompare(b.validFrom)
  );
}

export function buildWidgetPayload(
  careRecipientName: string,
  nextFeedAt: Date | null,
  scheduledMedications: Medication[],
  medicationEvents: MedicationEvent[],
  now: Date,
  theme: ThemeTokens
): WidgetPayload {
  return {
    version: WIDGET_PAYLOAD_VERSION,
    careRecipientName,
    feedEntries: computeFeedWidgetEntries(nextFeedAt, now),
    medicationEntries: computeMedicationWidgetEntries(scheduledMedications, medicationEvents, now),
    theme: pickWidgetTheme(theme),
  };
}
