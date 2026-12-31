import { supabase } from '@/lib/supabase/client';
import { sessionStorage } from '@/lib/supabase/session-storage';

// Everything about whether this browser gets reminders. The server decides when
// to send them (supabase/functions/send-reminders) and public/sw.js shows them.

export type RemindersStatus =
  /** An iPhone or iPad browser tab: only the Home Screen app can have them. */
  | 'needs-install'
  | 'unsupported'
  /** The database or this build isn't ready for reminders. */
  | 'not-set-up'
  | 'blocked'
  | 'off'
  | 'on';

export type RemindersState = { status: RemindersStatus; showDetails: boolean };

// Remembers that someone turned reminders on here, and who. Browsers can drop a
// subscription by themselves, and this is how that is noticed and put right.
const CHOICE_KEY = 'maddielog.reminders';
type Choice = { userId: string; showDetails: boolean };

const SIGN_OUT_TIMEOUT_MS = 3_000;

const publicKey = process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY;

async function readChoice(): Promise<Choice | null> {
  const stored = await sessionStorage.getItem(CHOICE_KEY);
  try {
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

const saveChoice = (choice: Choice) => sessionStorage.setItem(CHOICE_KEY, JSON.stringify(choice));

function unavailableStatus(): RemindersStatus | null {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    // iPads call themselves Macs, but no Mac has a touchscreen.
    const isAppleMobile =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const isInstalled = window.matchMedia('(display-mode: standalone)').matches;
    return isAppleMobile && !isInstalled ? 'needs-install' : 'unsupported';
  }
  return publicKey ? null : 'not-set-up';
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const binary = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function usesCurrentKey(subscription: PushSubscription): boolean {
  const used = subscription.options.applicationServerKey;
  // Not every browser says which key it used.
  if (!used || !publicKey) return true;
  const usedBytes = new Uint8Array(used);
  const wanted = decodeKey(publicKey);
  return usedBytes.length === wanted.length && usedBytes.every((byte, i) => byte === wanted[i]);
}

async function subscribe(showDetails: boolean): Promise<void> {
  if (!publicKey) throw new Error('No public key for reminders');
  await navigator.serviceWorker.register('/sw.js');
  const registration = await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !usesCurrentKey(subscription)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(publicKey),
  });

  const { endpoint, keys } = subscription.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', {
    new_endpoint: endpoint ?? '',
    new_p256dh: keys?.p256dh ?? '',
    new_auth_key: keys?.auth ?? '',
    new_show_details: showDetails,
  });
  if (error) throw new Error(error.message);
}

async function unsubscribe(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  // Either is enough to stop reminders, so only both failing is a failure.
  const [saved, inBrowser] = await Promise.all([
    supabase
      .rpc('delete_push_subscription', { target_endpoint: subscription.endpoint })
      .then(({ error }) => !error),
    subscription.unsubscribe().catch(() => false),
  ]);
  if (!saved && !inBrowser) throw new Error('Could not turn reminders off');
}

async function isSetUp(): Promise<boolean> {
  const { error } = await supabase.from('push_subscriptions').select('id').limit(1);
  if (!error) return true;
  // The table doesn't exist: the migration hasn't been applied.
  if (error.code === 'PGRST205' || error.code === '42P01') return false;
  throw new Error(error.message);
}

// Runs one at a time, so that opening the app, the switch in Settings and
// signing out can't undo each other halfway.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

/** Says whether reminders are on here, renewing them first if they should be. */
export function checkReminders(userId: string): Promise<RemindersState> {
  return inTurn(async () => {
    const off = (status: RemindersStatus) => ({ status, showDetails: false });
    const unavailable = unavailableStatus();
    if (unavailable) return off(unavailable);

    const choice = await readChoice();
    if (choice && choice.userId !== userId) {
      // Someone else used this browser and never signed out.
      await unsubscribe();
      await sessionStorage.removeItem(CHOICE_KEY);
    }
    if (!(await isSetUp())) return off('not-set-up');
    if (Notification.permission === 'denied') return off('blocked');
    if (choice?.userId !== userId || Notification.permission !== 'granted') return off('off');

    await subscribe(choice.showDetails);
    return { status: 'on', showDetails: choice.showDetails };
  });
}

/** Call straight from a tap: browsers only ask for permission in response to one. */
export async function startReminders(userId: string): Promise<RemindersState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { status: permission === 'denied' ? 'blocked' : 'off', showDetails: false };
  }
  return inTurn(async () => {
    await subscribe(false);
    await saveChoice({ userId, showDetails: false });
    return { status: 'on', showDetails: false };
  });
}

export function setShowDetails(userId: string, showDetails: boolean): Promise<RemindersState> {
  return inTurn(async () => {
    await subscribe(showDetails);
    await saveChoice({ userId, showDetails });
    return { status: 'on', showDetails };
  });
}

export async function requestTestReminder(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) throw new Error('No subscription to test');
  const { error } = await supabase.rpc('request_test_reminder', {
    target_endpoint: subscription.endpoint,
  });
  if (error) throw new Error(error.message);
}

export function turnOffReminders(): Promise<RemindersState> {
  return inTurn(async () => {
    await unsubscribe();
    await sessionStorage.removeItem(CHOICE_KEY);
    return { status: 'off', showDetails: false };
  });
}

/** For signing out, which shouldn't be held up by a slow connection. */
export async function stopReminders(): Promise<void> {
  if (unavailableStatus() || !(await readChoice())) return;
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, SIGN_OUT_TIMEOUT_MS));
  await Promise.race([turnOffReminders(), timeout]);
}
