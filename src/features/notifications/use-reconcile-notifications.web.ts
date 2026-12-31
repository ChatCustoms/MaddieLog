import { useEffect } from 'react';

import { useSession } from '@/features/auth/session-provider';
import { checkReminders } from '@/features/reminders/device-reminders.web';

// The web app schedules nothing itself: the server sends its reminders. This
// only renews this browser's subscription whenever the app opens, because
// browsers can drop one without saying so. A separate file (rather than a
// Platform check) keeps expo-notifications, which has no web version, out of
// the web bundle.
export function useReconcileNotifications(): void {
  const { session } = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    checkReminders(userId).catch((error) => console.warn('Failed to renew reminders', error));
  }, [userId]);
}
