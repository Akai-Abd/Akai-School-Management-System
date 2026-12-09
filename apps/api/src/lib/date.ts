/** Format the current calendar date (YYYY-MM-DD) in a school's IANA timezone. */
export function schoolLocalDate(timezone?: string | null, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
