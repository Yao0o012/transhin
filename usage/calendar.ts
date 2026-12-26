// Each boundary is a local calendar date. Overnight offset changes make
// adding 24 hours to today's timestamp incorrect.
export function usageCalendar(now = Date.now()) {
  const date = new Date(now);
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  return {
    now,
    day: new Date(year, month, day).getTime(),
    resetAt: new Date(year, month, day + 1).getTime(),
  };
}
