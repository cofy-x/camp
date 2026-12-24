import { Button, Checkbox } from '@cofy-x/camp-platinum';

type PolicyChoice = { id: string; name: string; enabled: boolean };

export function PolicySelection({
  field,
  label,
  prompt,
  choices,
  selected,
  onChange,
  max,
  compact = false,
}: {
  field: 'actors' | 'participantAgentIds';
  label: string;
  prompt: string;
  choices: PolicyChoice[];
  selected: string[];
  onChange: (ids: string[]) => void;
  max?: number;
  compact?: boolean;
}) {
  const available = choices.filter((choice) => choice.enabled);
  const names = selected.flatMap((id) => {
    const choice = available.find((choice) => choice.id === id);
    return choice ? [choice.name] : [];
  });
  const unavailable = selected.filter(
    (id) => !available.some((choice) => choice.id === id),
  );
  const visibleNames = compact ? names.slice(0, 3) : names;
  const summary =
    visibleNames.join(', ') +
    (names.length > visibleNames.length
      ? ` +${names.length - visibleNames.length} more`
      : '');
  return (
    <fieldset className="automation-policy-selection">
      <legend>{label}</legend>
      <details className="automation-policy-picker">
        <summary
          data-policy-field={field}
          className={summary ? 'p9-body-text' : undefined}
        >
          {summary || prompt}
        </summary>
        <div className="automation-policy-choice-list">
          {available.map((choice) => (
            <Checkbox
              key={choice.id}
              label={choice.name}
              checked={selected.includes(choice.id)}
              disabled={
                !selected.includes(choice.id) &&
                max !== undefined &&
                selected.length >= max
              }
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, choice.id]
                    : selected.filter((id) => id !== choice.id),
                )
              }
            />
          ))}
          {!available.length && <p>No available choices.</p>}
        </div>
      </details>
      {unavailable.map((id) => {
        const name = choices.find((choice) => choice.id === id)?.name ?? id;
        return (
          <div className="automation-policy-unavailable" key={id}>
            <span>{name} · Unavailable</span>
            <Button
              data-policy-field={
                field === 'participantAgentIds' ? 'unavailableAgent' : undefined
              }
              aria-label={`Remove ${name}`}
              onClick={() =>
                onChange(selected.filter((selected) => selected !== id))
              }
            >
              Remove
            </Button>
          </div>
        );
      })}
    </fieldset>
  );
}
