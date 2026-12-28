const shortDay = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
});
const shortClock = new Intl.DateTimeFormat('en', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatTimestamp(value?: string, fallback = ''): string {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toLocaleString();
}

export function formatShortStamp(value: string, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return (
    date.toDateString() === now.toDateString() ? shortClock : shortDay
  ).format(date);
}

export function formatMessageTime(value: string): string {
  return new Date(value).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatMessageTimestamp(value: string): string {
  return new Date(value).toLocaleString('en-US');
}

export function formatDueDate(dueAt?: string): string {
  if (!dueAt) return '';
  return `Due ${dueAt.length === 10 ? dueAt : new Date(dueAt).toLocaleDateString()}`;
}
