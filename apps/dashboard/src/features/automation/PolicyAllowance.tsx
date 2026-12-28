import { useRevealInvalidInDetails } from '../../shared/hooks/useRevealInvalidInDetails';
import { WorkBudgetEditor } from '../workitems/WorkBudgetEditor';
import type { PolicySettings } from './policyDraft';

export function PolicyAllowance({
  values,
  enabled,
  disabled,
  edit,
}: {
  values: PolicySettings;
  enabled: boolean;
  disabled: boolean;
  edit: (change: Partial<PolicySettings>) => void;
}) {
  const revealInvalid = useRevealInvalidInDetails();
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  return (
    <fieldset disabled={disabled}>
      <legend>Allowance</legend>
      <dl className="automation-policy-allowance-summary">
        <dt>Per task</dt>
        <dd>
          {values.maxTurns} turns · {values.maxModelRequests} model requests
        </dd>
        <dt>Per day</dt>
        <dd>
          {values.dailyEvaluations} assessments · {values.dailyTasks}{' '}
          {values.dailyTasks === 1 ? 'task' : 'tasks'}
        </dd>
        <dt>Per work item</dt>
        <dd>
          {values.itemBudget.maxEvaluations} assessments ·{' '}
          {values.itemBudget.maxTasks}{' '}
          {values.itemBudget.maxTasks === 1 ? 'task' : 'tasks'} ·{' '}
          {values.itemBudget.maxModelRequests} model requests ·{' '}
          {values.itemBudget.maxActions}{' '}
          {values.itemBudget.maxActions === 1 ? 'action' : 'actions'} ·{' '}
          {values.itemBudget.maxFollowUps}{' '}
          {values.itemBudget.maxFollowUps === 1 ? 'follow-up' : 'follow-ups'}
        </dd>
      </dl>
      <details
        className="automation-policy-allowance-editor"
        onInvalid={revealInvalid}
      >
        <summary>Adjust allowance</summary>
        <div className="automation-policy-limits">
          <label>
            Turns per task
            <input
              className="p9-field"
              type="number"
              min={1}
              max={24}
              required
              data-policy-field="maxTurns"
              value={values.maxTurns}
              onChange={(event) =>
                edit({ maxTurns: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Model requests per task
            <input
              className="p9-field"
              type="number"
              min={1}
              max={96}
              required
              data-policy-field="maxModelRequests"
              value={values.maxModelRequests}
              onChange={(event) =>
                edit({ maxModelRequests: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Daily assessments
            <input
              className="p9-field"
              type="number"
              min={enabled ? 1 : 0}
              max={1000}
              required
              data-policy-field="dailyEvaluations"
              value={values.dailyEvaluations}
              onChange={(event) =>
                edit({ dailyEvaluations: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Daily tasks
            <input
              className="p9-field"
              type="number"
              min={enabled ? 1 : 0}
              max={100}
              required
              data-policy-field="dailyTasks"
              value={values.dailyTasks}
              onChange={(event) =>
                edit({ dailyTasks: Number(event.target.value) })
              }
            />
          </label>
        </div>
        <WorkBudgetEditor
          value={values.itemBudget}
          onChange={(itemBudget) => edit({ itemBudget })}
          label="Total allowance per work item"
        />
      </details>
      <small>
        Daily limits reset at 00:00 UTC (
        {reset.toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        })}
        ). Request allowances are not billing caps.
      </small>
    </fieldset>
  );
}
