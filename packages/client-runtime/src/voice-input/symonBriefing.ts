// oxlint-disable effecttsgo/global-date -- a render helper that reads the wall clock by default.
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** A briefing's YYYY-MM-DD date: "Sat 26" within a week, "Jan 20" beyond it. */
export function symonBriefingDay(date: string, locale: string, now = Date.now()) {
  const at = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return "";
  const near = at.getTime() - now < WEEK_MS;
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" }).format(at);
  const lead = new Intl.DateTimeFormat(locale, {
    ...(near ? { weekday: "short" } : { month: "short" }),
    timeZone: "UTC",
  }).format(at);
  return `${lead} ${day}`;
}
