import { useId, useState } from 'react';
import { Select } from '@cofy-x/camp-platinum';
import type { AutomationPolicy } from '../automation/api';
import { GitHubDeliveryChooser } from '../github-delivery/GitHubDeliveryChooser';
import { WorkBudgetEditor } from './WorkBudgetEditor';
import { EvidenceChooser } from '../source-events/EvidenceChooser';
import type { WorkItemDefaults, WorkItemInput } from './api';
import { initialWorkBudget, localDateTime } from './workSettings';

export type WorkCreationOptionValues = Pick<
  WorkItemInput,
  | 'budget'
  | 'completionCriteria'
  | 'completionMode'
  | 'dueAt'
  | 'evidenceIds'
  | 'expiresAt'
  | 'githubDelivery'
  | 'policyId'
> & { expiryEdited?: boolean };

const githubDestinations = {
  pr: 'GitHub · Pull request',
  merge: 'GitHub · Merge',
  release: 'GitHub · Merge and release',
};

export function WorkCreationOptions({
  values,
  roomId,
  defaults,
  delegated,
  delegating,
  custom,
  disabled,
  useGitHub,
  onDeliveryDestinationChange,
  onChange,
}: {
  values: WorkCreationOptionValues;
  roomId: string;
  defaults: WorkItemDefaults | null;
  delegated: AutomationPolicy[];
  delegating: boolean;
  custom: boolean;
  disabled: boolean;
  useGitHub: boolean;
  onDeliveryDestinationChange: (github: boolean) => void;
  onChange: (change: Partial<WorkCreationOptionValues>) => void;
}) {
  const group = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const completion = values.completionMode ?? 'human';
  const budget = values.budget ?? defaults?.budget ?? initialWorkBudget;
  const expiresAt = values.expiryEdited
    ? (values.expiresAt ?? '')
    : localDateTime(values.expiresAt ?? defaults?.expiresAt ?? '');
  return (
    <fieldset
      className="work-creation-options"
      aria-label="Work options"
      disabled={disabled}
    >
      {delegating && custom && (
        <>
          <details name={group} className="work-creation-option-section">
            <summary>
              <span>Delivery</span>
              <span className="work-creation-option-current">
                {values.githubDelivery
                  ? githubDestinations[values.githubDelivery.mode]
                  : useGitHub
                    ? 'Choose a repository'
                    : 'Room files'}
              </span>
            </summary>
            <div className="work-creation-option-fields">
              <div className="work-creation-option-pair">
                <Select
                  label="Completion"
                  value={completion}
                  onChange={(event) => {
                    const completionMode = event.target.value;
                    if (
                      completionMode === 'automatic' ||
                      completionMode === 'human'
                    )
                      onChange({ completionMode });
                  }}
                >
                  <option value="automatic">When the goal is met</option>
                  <option value="human">I'll confirm</option>
                </Select>
                <Select
                  label="Destination"
                  value={useGitHub ? 'github' : 'room'}
                  onChange={(event) =>
                    onDeliveryDestinationChange(event.target.value === 'github')
                  }
                >
                  <option value="room">Room files</option>
                  <option value="github">GitHub</option>
                </Select>
              </div>
              {useGitHub && (
                <GitHubDeliveryChooser
                  value={values.githubDelivery}
                  onChange={(githubDelivery) => onChange({ githubDelivery })}
                />
              )}
            </div>
          </details>
          <details name={group} className="work-creation-option-section">
            <summary>
              <span>Allowance</span>
              <span className="work-creation-option-current">
                {budget.maxTasks}{' '}
                {budget.maxTasks === 1 ? 'collaboration' : 'collaborations'} ·{' '}
                {budget.maxModelRequests}{' '}
                {budget.maxModelRequests === 1 ? 'request' : 'requests'}
                {expiresAt && ` · Expires ${expiresAt.replace('T', ' ')}`}
              </span>
            </summary>
            <div className="work-creation-option-fields">
              <WorkBudgetEditor
                value={budget}
                onChange={(budget) => onChange({ budget })}
              />
              <label className="work-creation-option-date">
                Authorization expires
                <input
                  className="p9-field"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(event) =>
                    onChange({
                      expiresAt: event.target.value,
                      expiryEdited: true,
                    })
                  }
                />
              </label>
              <p>
                Limits apply across all work sessions. Expiry stops new
                automatic work.
              </p>
            </div>
          </details>
        </>
      )}
      <details
        name={group}
        className="work-creation-option-section"
        onToggle={(event) => {
          if (event.currentTarget === event.target)
            setDetailsOpen(event.currentTarget.open);
        }}
      >
        <summary>
          <span>Details</span>
          <span className="work-creation-option-current">
            {values.dueAt ? `Due ${values.dueAt}` : 'Due date, context'}
          </span>
        </summary>
        <div className="work-creation-option-fields">
          <label className="work-creation-option-date">
            Due date
            <input
              className="p9-field"
              type="date"
              value={values.dueAt ?? ''}
              onChange={(event) => onChange({ dueAt: event.target.value })}
            />
          </label>
          <label>
            Complete when
            <textarea
              className="p9-field"
              rows={2}
              placeholder={
                delegating && values.completionMode === 'automatic'
                  ? 'Use the goal above'
                  : undefined
              }
              value={values.completionCriteria ?? ''}
              onChange={(event) =>
                onChange({ completionCriteria: event.target.value })
              }
            />
          </label>
          {detailsOpen && (
            <EvidenceChooser
              roomId={roomId}
              selected={values.evidenceIds ?? []}
              onChange={(evidenceIds) => onChange({ evidenceIds })}
            />
          )}
          {delegating && (delegated.length > 0 || values.policyId) && (
            <Select
              label="Future follow-up"
              value={values.policyId ?? ''}
              onChange={(event) => onChange({ policyId: event.target.value })}
            >
              <option value="">I'll decide</option>
              {delegated.map((policy) => (
                <option value={policy.id} key={policy.id}>
                  {policy.sourceId === 'room' ? 'Room rule' : policy.sourceId}
                </option>
              ))}
              {values.policyId &&
                !delegated.some((policy) => policy.id === values.policyId) && (
                  <option value={values.policyId}>
                    Saved rule unavailable
                  </option>
                )}
            </Select>
          )}
        </div>
      </details>
    </fieldset>
  );
}
