import { Button, Radio } from '@cofy-x/camp-platinum';
import type { AutomationPolicy } from '../automation/api';
import { GitHubDeliverySummary } from '../github-delivery/GitHubDeliverySummary';
import type { Agent } from '../workspace/api';
import type { ProjectSettings, WorkItemDefaults } from './api';
import type { CreateDraft } from './creationDraft';
import type { useWorkExecution } from './useWorkExecution';
import { WorkGrant, WorkSetupNotice, type workStartBlock } from './WorkGrant';

export function WorkDelegationSection({
  delegating,
  roomId,
  contextReady,
  defaults,
  project,
  staleProject,
  usesProject,
  settingsModeId,
  startNoticeId,
  disabled,
  members,
  participants,
  first,
  values,
  execution,
  blockedStart,
  incompleteGitHub,
  selectedPolicy,
  settingsError,
  onRetrySettings,
  onUsePersonalDefaults,
  onCustomizeWork,
  onEdit,
  onDeliveryReady,
}: {
  delegating: boolean;
  roomId: string;
  contextReady: boolean;
  defaults: WorkItemDefaults | null;
  project?: ProjectSettings;
  staleProject: boolean;
  usesProject: boolean;
  settingsModeId: string;
  startNoticeId: string;
  disabled: boolean;
  members: Agent[];
  participants: string[];
  first: string;
  values: CreateDraft;
  execution: ReturnType<typeof useWorkExecution>;
  blockedStart?: ReturnType<typeof workStartBlock>;
  incompleteGitHub: boolean;
  selectedPolicy?: AutomationPolicy;
  settingsError: string;
  onRetrySettings: () => void;
  onUsePersonalDefaults: () => void;
  onCustomizeWork: () => void;
  onEdit: (change: Partial<CreateDraft>) => void;
  onDeliveryReady: (ready: boolean) => void;
}) {
  return (
    <>
      {delegating && roomId && contextReady && defaults && (
        <fieldset className="work-proposal" disabled={disabled}>
          <legend>Agent access</legend>
          {project && !staleProject && (
            <fieldset
              className="work-default-mode"
              aria-label="Settings for this Work"
            >
              <Radio
                name={settingsModeId}
                label="Use my defaults"
                checked={usesProject}
                onChange={onUsePersonalDefaults}
              />
              <Radio
                name={settingsModeId}
                label="This Work only"
                checked={!usesProject}
                onChange={onCustomizeWork}
              />
            </fieldset>
          )}
          <WorkGrant
            members={members}
            selected={participants}
            completionMode={values.completionMode}
            limits={defaults.execution}
            maxRequests={
              values.budget?.maxModelRequests ??
              defaults.budget.maxModelRequests
            }
            editable={!usesProject && !staleProject}
            showTotalAllowance
            execution={execution}
            executionNoticeId={blockedStart ? undefined : startNoticeId}
            firstAgentId={first}
            onChange={(participantAgentIds) => onEdit({ participantAgentIds })}
            onFirstChange={(firstAgentId) => onEdit({ firstAgentId })}
          />
          {blockedStart && (
            <WorkSetupNotice
              roomId={roomId}
              blocked={blockedStart}
              id={startNoticeId}
            />
          )}
          {values.githubDelivery && (
            <GitHubDeliverySummary
              value={values.githubDelivery}
              onReady={onDeliveryReady}
            />
          )}
          {values.githubDelivery && values.completionMode !== 'automatic' && (
            <p role="alert" className="app-error">
              GitHub delivery requires automatic completion.
            </p>
          )}
          {incompleteGitHub && (
            <p role="status">
              Choose a GitHub repository or switch to Room files.
            </p>
          )}
        </fieldset>
      )}
      {delegating &&
        contextReady &&
        values.policyId &&
        !selectedPolicy &&
        !settingsError && (
          <p className="app-error" role="alert">
            The saved follow-up rule is unavailable.{' '}
            <Button
              disabled={disabled}
              onClick={() => onEdit({ policyId: '' })}
            >
              Clear follow-up rule
            </Button>
          </p>
        )}
      {delegating && selectedPolicy && (
        <div className="work-item-delegation">
          <p>
            Future evidence may start work automatically under this rule and the
            total allowance.
          </p>
          {selectedPolicy.allowComments && (
            <p>
              May send questions and results as comments to the configured
              source.
            </p>
          )}
          <details>
            <summary>Automatic follow-up rule</summary>
            <pre>{selectedPolicy.rules}</pre>
          </details>
        </div>
      )}
      {staleProject && project && (
        <p role="alert" className="app-error">
          Work defaults changed.{' '}
          <Button onClick={onUsePersonalDefaults}>Use current defaults</Button>{' '}
          <Button onClick={onCustomizeWork}>
            Keep these choices for this Work
          </Button>
        </p>
      )}
      {staleProject && !project && (
        <p role="alert" className="app-error">
          Work defaults are disabled. Your goal and choices are preserved.{' '}
          <Button onClick={onCustomizeWork}>
            Keep these choices for this Work
          </Button>
        </p>
      )}
      {delegating &&
        roomId &&
        (!contextReady || !defaults) &&
        !settingsError && <p role="status">Loading work settings…</p>}
      {delegating && settingsError && (
        <p className="app-error" role="alert">
          {settingsError}{' '}
          <Button onClick={onRetrySettings}>Retry work settings</Button>
          {values.policyId && (
            <Button onClick={() => onEdit({ policyId: '' })}>
              Clear follow-up rule
            </Button>
          )}
        </p>
      )}
    </>
  );
}
