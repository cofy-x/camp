import { useId } from 'react';
import { Button, Radio } from '@cofy-x/camp-platinum';
import type {
  PolicyChange,
  PolicyChoice,
  PolicyDraft,
  PolicySettings,
} from './policyDraft';

export function PolicyReview({
  original,
  revision,
  changes,
  onChoose,
}: {
  original: number;
  revision: number;
  changes: PolicyChange[];
  onChoose: (key: string, choice: PolicyChoice) => void;
}) {
  const id = useId();
  return (
    <section className="automation-policy-review" aria-labelledby={id}>
      <h3 id={id}>Review policy changes</h3>
      <p>
        The saved policy changed from revision {original} to {revision}.{' '}
        {changes.some((change) => change.conflict)
          ? 'Choose a value for each conflict. Other changes are combined automatically.'
          : changes.length
            ? 'These changes can be combined without conflicts.'
            : 'No editable fields changed.'}
      </p>
      {changes.map(
        ({ key, label, original, mine, saved, choice, conflict }) => (
          <fieldset key={key}>
            <legend>{label}</legend>
            <div className="automation-comparison">
              <div>
                <strong>Original</strong>
                <p>{original}</p>
              </div>
              {(['saved', 'mine'] as const).map((side) => {
                const caption = side === 'mine' ? 'Your draft' : 'Saved policy';
                return (
                  <div key={side} data-selected={choice === side}>
                    {conflict ? (
                      <Radio
                        name={id + key}
                        aria-describedby={id + key + side}
                        label={caption}
                        checked={choice === side}
                        onChange={() => onChoose(key, side)}
                      />
                    ) : (
                      <strong>
                        {caption}
                        {choice === side && ' · kept'}
                      </strong>
                    )}
                    <p id={id + key + side}>{side === 'mine' ? mine : saved}</p>
                  </div>
                );
              })}
            </div>
          </fieldset>
        ),
      )}
    </section>
  );
}

export function ReviewActions({
  pending,
  values,
  revision,
  saved,
  onApply,
}: {
  pending: number;
  values: PolicySettings | null;
  revision: number;
  saved: PolicySettings;
  onApply: (draft: PolicyDraft | null) => void;
}) {
  return (
    <div className="automation-save-row">
      <span role="status">
        {pending
          ? `Choose a value for ${pending} ${pending === 1 ? 'field' : 'fields'}.`
          : values
            ? 'Review the combined draft before saving.'
            : 'The saved policy will be kept.'}
      </span>
      <Button
        primary
        disabled={pending > 0}
        onClick={() =>
          onApply(values ? { revision, base: saved, values } : null)
        }
      >
        {values || pending ? 'Apply to Draft' : 'Use Saved Policy'}
      </Button>
    </div>
  );
}
