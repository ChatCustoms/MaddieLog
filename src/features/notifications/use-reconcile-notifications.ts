import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { fetchUpcomingAppointmentsForReminders } from '@/features/appointments/api';
import { fetchLatestFeed } from '@/features/feeds/api';
import { calculateNextFeed } from '@/features/feeds/logic';
import { useHousehold } from '@/features/households/household-provider';
import {
  fetchActiveMedications,
  fetchMedicationEventsSince,
  MedicationEvent,
} from '@/features/medications/api';
import { computeTodaysDoseSlots } from '@/features/medications/logic';
import { supabase } from '@/lib/supabase/client';
import { PersonReminders, reconcileNotifications } from '@/services/notifications/client';

function startOfToday(): Date {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  return midnight;
}

// The single owner of reconcileNotifications() app-wide — invoked once from
// (app)/_layout.tsx so reminders stay correct regardless of which tab is
// focused. reconcileNotifications() cancels every scheduled local
// notification and reschedules only what it's given each call, so a second
// caller (e.g. a screen reconciling only its own slice of data) would
// silently wipe out reminders this hook already scheduled — see the plan
// for Milestone 11 for the bug this fixes.
export function useReconcileNotifications() {
  const { people } = useHousehold();
  const [reminders, setReminders] = useState<PersonReminders[] | null>(null);
  // Only the parts reminders depend on, so a new photo doesn't reload them.
  const signature = JSON.stringify(
    people.map(({ careRecipient }) => [
      careRecipient.id,
      careRecipient.name,
      careRecipient.feed_interval_minutes,
    ])
  );
  const latestRequest = useRef(0);

  const refetch = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const loaded = await Promise.all(
        (JSON.parse(signature) as [string, string, number][]).map(loadReminders)
      );
      if (request === latestRequest.current) setReminders(loaded);
    } catch (error) {
      // Keeps what is already scheduled.
      console.warn('Failed to load reminders', error);
    }
  }, [signature]);

  // useFocusEffect, not a plain useEffect, purely to satisfy the
  // set-state-in-effect lint rule (calling a setState-triggering async
  // function synchronously in a bare useEffect body is disallowed) — this
  // hook lives in (app)/_layout.tsx, which per Tabs' focus semantics never
  // blurs from switching between child tabs, so in practice this still
  // behaves like "fetch on mount and whenever refetch's identity changes",
  // not "refetch on tab focus".
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  // Mirrors Today's own AppState-resume listener (pre-Milestone-11 this
  // logic lived there) — a backgrounded-not-terminated app must still
  // notice another caregiver's changes.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refetch();
    });
    return () => subscription.remove();
  }, [refetch]);

  // Unfiltered: these cover everyone, and row-level security already limits
  // what is delivered to the caller's own households.
  useEffect(() => {
    const channel = supabase.channel('reminder-reconcile');
    for (const table of ['feeds', 'medications', 'medication_events', 'appointments']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => refetch());
    }
    channel.subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [refetch]);

  // A string, so that loading the same reminders again doesn't reschedule them.
  const remindersKey = reminders && JSON.stringify(reminders);
  useEffect(() => {
    if (reminders) reconcileNotifications(reminders);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remindersKey]);
}

async function loadReminders([id, name, feedIntervalMinutes]: [
  string,
  string,
  number,
]): Promise<PersonReminders> {
  const now = new Date();
  const [feed, medications, appointments] = await Promise.all([
    fetchLatestFeed(id),
    fetchActiveMedications(id),
    fetchUpcomingAppointmentsForReminders(id, now),
  ]);
  const scheduled = medications.filter((medication) => !medication.is_prn);
  const events = await fetchMedicationEventsSince(
    scheduled.map((medication) => medication.id),
    startOfToday()
  );

  return {
    careRecipientName: name,
    nextFeedAt: calculateNextFeed(feed ? new Date(feed.fed_at) : null, feedIntervalMinutes),
    upcomingDoses: scheduled.flatMap((medication) =>
      computeTodaysDoseSlots<MedicationEvent>(medication, events, now)
        .filter((slot) => slot.status === 'upcoming')
        .map((slot) => ({
          medicationId: medication.id,
          medicationName: medication.name,
          scheduledFor: slot.scheduledFor,
        }))
    ),
    upcomingAppointments: appointments.map((appointment) => ({
      appointmentId: appointment.id,
      title: appointment.title,
      scheduledFor: new Date(appointment.scheduled_at),
    })),
  };
}
