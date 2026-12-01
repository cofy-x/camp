import './record.css';

export function recordLabel(value: string, labels?: Record<string, string>) {
  if (labels && Object.hasOwn(labels, value)) return labels[value];
  return value
    .replace(/[._-]+/g, ' ')
    .replace(/^./u, (first) => first.toUpperCase());
}

export function RecordTime({
  value,
  prefix,
}: {
  value: string;
  prefix?: string;
}) {
  if (!value) return null;
  const date = new Date(value);
  return (
    <time dateTime={value} title={date.toLocaleString()}>
      {prefix && `${prefix} `}
      {date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'medium',
      })}
    </time>
  );
}
