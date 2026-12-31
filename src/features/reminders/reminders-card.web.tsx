import { useEffect, useState } from 'react';

import { CareCard } from '@/components/care-card';
import { PrimaryButton } from '@/components/primary-button';
import { ThemedText } from '@/components/themed-text';
import { ToggleRow } from '@/components/toggle-row';
import { useSession } from '@/features/auth/session-provider';
import { useHousehold } from '@/features/households/household-provider';

import {
  checkReminders,
  RemindersState,
  RemindersStatus,
  requestTestReminder,
  setShowDetails,
  startReminders,
  turnOffReminders,
} from './device-reminders.web';
import { clocksMatch, describeTimeZone, deviceTimeZone } from './time-zone';

type Message = { text: string; isError: boolean };

const TRY_AGAIN = 'Please check your connection and try again.';

const UNAVAILABLE: Partial<Record<RemindersStatus, string>> = {
  'needs-install':
    'On iPhone and iPad, reminders need MaddieLog on your Home Screen. In Safari, tap Share, then “Add to Home Screen”. Open MaddieLog from there and come back to this page.',
  unsupported:
    "This browser can't show reminders. On a computer or Android, try an up-to-date Chrome, Edge or Firefox. iPhone and iPad need iOS 16.4 or later.",
  'not-set-up': "Reminders aren't set up for the web app yet, so none will be sent.",
  blocked:
    "Notifications from MaddieLog are blocked on this device. Allow them in your browser's or phone's notification settings, then reopen MaddieLog.",
};

export function RemindersCard(): React.ReactNode {
  const { session } = useSession();
  const { household, people, saveTimeZone } = useHousehold();
  const userId = session?.user?.id ?? null;

  const [state, setState] = useState<RemindersState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // What a switch was just moved to, shown until it is saved or fails.
  const [pending, setPending] = useState<Partial<{ isOn: boolean; showDetails: boolean }> | null>(
    null
  );
  const [busyButton, setBusyButton] = useState<'test' | 'time-zone' | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    checkReminders(userId)
      .then((checked) => {
        if (cancelled) return;
        setLoadFailed(false);
        setState(checked);
      })
      .catch((error) => {
        console.warn('Failed to check reminders', error);
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, loadAttempt]);

  if (!household || !userId) return null;

  const timeZone = household.time_zone;
  const isOn = pending?.isOn ?? state?.status === 'on';
  const isBusy = pending !== null || busyButton !== null;

  const handleToggle = async (turnOn: boolean) => {
    if (isBusy) return;
    setMessage(null);
    setPending({ isOn: turnOn });
    try {
      const next = await (turnOn ? startReminders(userId) : turnOffReminders());
      // Medication reminders can't be timed without one.
      if (next.status === 'on' && !timeZone) {
        const { error } = await saveTimeZone(deviceTimeZone());
        if (error) console.warn('Failed to save the time zone', error);
      }
      setState(next);
      if (turnOn && next.status === 'off') {
        setMessage({
          isError: true,
          text: 'Reminders stay off until you allow notifications. Turn the switch on to be asked again.',
        });
      } else if (next.status !== 'blocked') {
        setMessage({
          isError: false,
          text: next.status === 'on' ? 'Reminders are on.' : 'Reminders are off.',
        });
      }
    } catch (error) {
      console.warn('Failed to change reminders', error);
      setMessage({
        isError: true,
        text: `Reminders weren't turned ${turnOn ? 'on' : 'off'}. ${TRY_AGAIN}`,
      });
    }
    setPending(null);
  };

  const handleShowDetails = async (showDetails: boolean) => {
    if (isBusy) return;
    setMessage(null);
    setPending({ showDetails });
    try {
      setState(await setShowDetails(userId, showDetails));
    } catch (error) {
      console.warn('Failed to change what reminders show', error);
      setMessage({ isError: true, text: `That wasn't saved. ${TRY_AGAIN}` });
    }
    setPending(null);
  };

  const handleTest = async () => {
    setMessage(null);
    setBusyButton('test');
    try {
      await requestTestReminder();
      setMessage({
        isError: false,
        text: 'A test is on its way. It should arrive within two minutes, even if you close MaddieLog.',
      });
    } catch (error) {
      console.warn('Failed to ask for a test reminder', error);
      setMessage({ isError: true, text: `The test wasn't sent. ${TRY_AGAIN}` });
    }
    setBusyButton(null);
  };

  const handleTimeZone = async () => {
    setMessage(null);
    setBusyButton('time-zone');
    const { error } = await saveTimeZone(deviceTimeZone());
    setBusyButton(null);
    if (error) console.warn('Failed to save the time zone', error);
    setMessage(
      error
        ? { isError: true, text: `The time zone wasn't saved. ${TRY_AGAIN}` }
        : { isError: false, text: 'Time zone saved.' }
    );
  };

  const unavailable = state ? UNAVAILABLE[state.status] : undefined;

  return (
    <CareCard icon="reminder" title="Reminders">
      {!state ? (
        loadFailed ? (
          <>
            <ThemedText type="default" accessibilityLiveRegion="polite">
              Couldn&apos;t check whether reminders are on. {TRY_AGAIN}
            </ThemedText>
            <PrimaryButton
              title="Try Again"
              variant="secondary"
              onPress={() => {
                setLoadFailed(false);
                setLoadAttempt((attempt) => attempt + 1);
              }}
            />
          </>
        ) : (
          <ThemedText type="small" themeColor="textSecondary">
            Checking reminders…
          </ThemedText>
        )
      ) : unavailable ? (
        <ThemedText type="default" accessibilityLiveRegion="polite">
          {unavailable}
        </ThemedText>
      ) : (
        <>
          <ToggleRow label="Reminders on this device" value={isOn} onValueChange={handleToggle} />
          <ThemedText type="small" themeColor="textSecondary">
            For feeds and medications when they&apos;re due, and appointments an hour ahead. They
            can be late or missed if this device is offline or silenced, so don&apos;t rely on them
            alone.
          </ThemedText>

          {state.status === 'on' ? (
            <>
              <ToggleRow
                label="Show medication and appointment names"
                value={pending?.showDetails ?? state.showDetails}
                onValueChange={handleShowDetails}
              />
              <ThemedText type="small" themeColor="textSecondary">
                Names can be read on a locked screen.{' '}
                {people.length > 1 ? 'Reminders always say which person they are for. ' : ''}If the
                MaddieLog iPhone or Android app is also on this phone, you&apos;ll get each reminder
                twice.
              </ThemedText>

              <ThemedText type="small" themeColor="textSecondary">
                {timeZone
                  ? `Medication times use ${describeTimeZone(timeZone)} for everyone in your household.`
                  : 'Medication reminders need a time zone for your household.'}
              </ThemedText>
              {!timeZone || !clocksMatch(timeZone, deviceTimeZone()) ? (
                <PrimaryButton
                  title={`Use ${describeTimeZone(deviceTimeZone())}`}
                  variant="secondary"
                  onPress={handleTimeZone}
                  isLoading={busyButton === 'time-zone'}
                  disabled={isBusy}
                />
              ) : null}

              <PrimaryButton
                title="Send a Test Reminder"
                variant="secondary"
                onPress={handleTest}
                isLoading={busyButton === 'test'}
                disabled={isBusy}
              />
            </>
          ) : null}
        </>
      )}

      {message || pending ? (
        <ThemedText
          type="small"
          themeColor={message?.isError ? 'statusCritical' : 'textSecondary'}
          accessibilityLiveRegion="polite"
        >
          {message?.text ?? 'Saving…'}
        </ThemedText>
      ) : null}
    </CareCard>
  );
}
