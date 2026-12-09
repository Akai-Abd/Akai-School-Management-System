/** Format the current calendar date (YYYY-MM-DD) in a school's IANA timezone. */
export function schoolLocalDate(timezone?: string | null, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

const MODULE_LABELS: Record<string, { label: string; tab: string; dateKey: string }> = {
  examinations: { label: 'Examination', tab: 'Examinations', dateKey: 'date' },
  messages: { label: 'Notice', tab: 'Messages', dateKey: 'publishDate' },
  homework: { label: 'Homework', tab: 'Homework', dateKey: 'dueDate' },
};

export function extractUpcomingEvents(
  records: Array<{ id: string; module: string; title: string; fields: unknown }>,
  fromDate: string,
  limit = 5,
) {
  return records
    .flatMap((record) => {
      const meta = MODULE_LABELS[record.module];
      if (!meta || !record.fields || typeof record.fields !== 'object') return [];
      const rawDate = (record.fields as Record<string, unknown>)[meta.dateKey];
      if (typeof rawDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || rawDate < fromDate) return [];
      return [{ id: record.id, module: record.module, tab: meta.tab, label: meta.label, title: record.title, date: rawDate }];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
    .slice(0, limit);
}
