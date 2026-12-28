import type { ReactNode, RefObject } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import type { AutomationPolicy } from './api';
import { ReviewActions } from './PolicyReview';
import type { PolicyDraft, PolicyProblem, PolicySettings } from './policyDraft';

function showField(
  form: HTMLFormElement | null,
  field: PolicyProblem['field'],
) {
  const selector = field.startsWith('itemBudget.')
    ? `[data-budget-field="${field.slice('itemBudget.'.length)}"]`
    : `[data-policy-field="${field}"]`;
  const target = form?.querySelector<HTMLElement>(selector);
  if (!target) return;
  const details = target.closest('details');
  if (details) details.open = true;
  const control = target.matches('summary')
    ? (details?.querySelector<HTMLInputElement>('input:enabled') ?? target)
    : target;
  control.scrollIntoView({ block: 'center', inline: 'nearest' });
  control.focus({ preventScroll: true });
}

export function PolicyFooter({
  form,
  formId,
  problemId,
  review,
  revision,
  saved,
  recovering,
  draftLoaded,
  draftError,
  hasDraft,
  feedback,
  problem,
  disabled,
  canSave,
  busy,
  policy,
  onApplyReview,
}: {
  form: RefObject<HTMLFormElement | null>;
  formId: string;
  problemId: string;
  review: { pending: number; values: PolicySettings | null } | null;
  revision: number;
  saved: PolicySettings;
  recovering: boolean;
  draftLoaded: boolean;
  draftError: string;
  hasDraft: boolean;
  feedback: ReactNode;
  problem: PolicyProblem | null;
  disabled: boolean;
  canSave: boolean;
  busy: boolean;
  policy?: AutomationPolicy;
  onApplyReview: (next: PolicyDraft | null) => void;
}) {
  return (
    <footer className="automation-policy-footer">
      {review ? (
        <ReviewActions
          pending={review.pending}
          values={review.values}
          revision={revision}
          saved={saved}
          onApply={onApplyReview}
        />
      ) : (
        <>
          {recovering && !draftLoaded && !draftError ? (
            <p role="status">Restoring your draft…</p>
          ) : (
            feedback
          )}
          {!recovering && (
            <div className="automation-save-row">
              {problem && !disabled ? (
                <>
                  <p className="app-error" id={problemId} role="alert">
                    {problem.message}
                  </p>
                  <Button
                    aria-describedby={problemId}
                    onClick={() => showField(form.current, problem.field)}
                  >
                    Show field
                  </Button>
                </>
              ) : (
                <span role="status">
                  {draftError
                    ? 'Review your private draft.'
                    : hasDraft
                      ? 'Unsaved policy'
                      : policy
                        ? `Saved · Revision ${revision}`
                        : ''}
                </span>
              )}
              <Button primary type="submit" form={formId} disabled={!canSave}>
                {busy ? 'Saving…' : 'Save Policy'}
              </Button>
            </div>
          )}
        </>
      )}
    </footer>
  );
}
