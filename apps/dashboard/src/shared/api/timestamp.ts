// Server timestamps use RFC3339Nano. Date.parse retains only milliseconds.
export function compareServerTimestamps(left: string, right: string): number {
  const milliseconds = Date.parse(left) - Date.parse(right);
  if (milliseconds !== 0 || left === right) return milliseconds;
  return nanoseconds(left) - nanoseconds(right);
}

function nanoseconds(timestamp: string): number {
  const fraction = timestamp.match(/\.(\d+)/)?.[1] ?? '';
  return Number(fraction.padEnd(9, '0'));
}
