import { combineDateAndTime } from '@/lib/dates/input';

// The database refuses anything earlier too.
const EARLIEST_YEAR = 1900;

// Noon, so that no time zone or clock change can shift it to another day.
function toDate(dateOfBirth: string): Date | null {
  return combineDateAndTime(dateOfBirth, '12:00');
}

/** Says what is wrong with a typed date, or null when it is fine. */
export function dateOfBirthError(text: string, now: Date): string | null {
  const date = toDate(text);
  if (!date) return 'Please enter a real date as YYYY-MM-DD, such as 2020-03-09.';
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  if (date > endOfToday) return "The date of birth can't be in the future.";
  if (date.getFullYear() < EARLIEST_YEAR) return 'Please check the year.';
  return null;
}

/** "March 9, 2020", in the order the device uses. */
export function formatDateOfBirth(dateOfBirth: string): string {
  return (
    toDate(dateOfBirth)?.toLocaleDateString([], {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }) ?? dateOfBirth
  );
}
