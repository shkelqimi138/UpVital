// Display helpers for times of day, in the clock the user picked (Profile → Units → Time: phone
// setting, 12-hour or 24-hour). lib/preferences.ts sets the clock here whenever the choice or the
// signed-in user changes. Pure (no native modules), so it's unit-tested and usable from lib/.

/** True = 24-hour, false = 12-hour, null = not set yet (the JS default for the phone's language). */
let use24HourClock: boolean | null = null;

export function setUse24HourClock(value: boolean | null): void {
  use24HourClock = value;
}

/** A time of day, e.g. "20:28" or "8:28 PM". `clock` overrides the app setting (tests). */
export function formatClockTime(date: Date, clock: boolean | null = use24HourClock): string {
  if (clock === null) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  // 24-hour is built by hand: Hermes on iOS can drop the leading zero ("0:05") for some languages.
  if (clock) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A date and time, e.g. "11 Dec 2026, 20:28", with the time in the user's clock. */
export function formatDateTime(date: Date, clock: boolean | null = use24HourClock): string {
  const day = date.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  return `${day}, ${formatClockTime(date, clock)}`;
}

/** An hour of the day as the user's clock shows it, e.g. "07:00" or "7:00 AM". */
export function formatHour(hour: number): string {
  return formatClockTime(new Date(2000, 0, 1, hour));
}
