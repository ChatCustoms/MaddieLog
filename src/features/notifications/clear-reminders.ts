import { reconcileNotifications } from '@/services/notifications/client';

/** Cancels every reminder this device has scheduled. */
export function clearReminders(): Promise<void> {
  return reconcileNotifications([]);
}
