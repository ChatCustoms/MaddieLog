export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** For example "Eastern Time (New York)". */
export function describeTimeZone(timeZone: string): string {
  const city = timeZone.split('/').pop()?.replace(/_/g, ' ');
  try {
    const name = new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'longGeneric' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value;
    return name ? `${name} (${city})` : timeZone;
  } catch {
    // An older browser that doesn't know this zone or this way of naming it.
    return timeZone;
  }
}

/** True when clocks in both read the same now and in six months. */
export function clocksMatch(first: string, second: string): boolean {
  if (first === second) return true;
  const now = new Date();
  const later = new Date(now.getTime() + 182 * 24 * 60 * 60_000);
  try {
    return [now, later].every((date) => {
      const [a, b] = [first, second].map((timeZone) => date.toLocaleString('en-US', { timeZone }));
      return a === b;
    });
  } catch {
    return false;
  }
}
