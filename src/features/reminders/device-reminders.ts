// Native fallback: the iPhone and Android apps schedule their own reminders
// (services/notifications). Web resolves device-reminders.web.ts.
export async function stopReminders(): Promise<void> {}
