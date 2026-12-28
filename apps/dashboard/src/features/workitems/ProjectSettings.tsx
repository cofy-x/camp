import { useEffect, useId, useRef, useState } from 'react';
import { Button, Checkbox } from '@cofy-x/camp-platinum';
import { request } from '../../shared/api/http';
import { useRevealInvalidInDetails } from '../../shared/hooks/useRevealInvalidInDetails';
import { useRead } from '../../shared/reads/useRead';
import { useAccount } from '../../team/AuthContext';
import { DraftRecovery } from '../../team/DraftRecovery';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import { useRecordedOperation } from '../../team/useRecordedOperation';
import type { AutomationPolicy } from '../automation/api';
import type { GitHubSource } from '../github/api';
import type { GitHubRepository } from '../github-delivery/api';
import type { Agent } from '../workspace/api';
import type { ProjectSettings as Settings } from './api';
import { canonicalJSON } from './creationDraft';
import {
  DefaultSection,
  ProjectDeliverySection,
} from './ProjectDeliverySection';
import { useWorkDefaults } from './useWorkDefaults';
import { WorkBudgetEditor } from './WorkBudgetEditor';
import { workAgentSummary, WorkParticipants } from './WorkGrant';
import './project-settings.css';

type Receipt = { kind: string; settings?: Settings };
const service = {
  receipt: (id: string) => request<Receipt>(`/project-setting-requests/${id}`),
  cancelReceipt: (id: string) =>
    request<Receipt>(`/project-setting-requests/${id}/cancel`, {
      method: 'POST',
      json: {},
    }),
};

export function ProjectSettings({
  roomId,
  members,
  policies,
}: {
  roomId: string;
  members: Agent[];
  policies: AutomationPolicy[];
}) {
  const { user } = useAccount();
  const sectionGroup = useId();
  const scopeId = useId();
  const [completionOpen, setCompletionOpen] = useState(false);
  const [choosingGitHub, setChoosingGitHub] = useState(false);
  const [confirmed, setConfirmed] = useState<Settings>();
  const read = useWorkDefaults(roomId);
  const draft = usePrivateDraft<Settings | null>(
    'conversation',
    `project-settings:${roomId}`,
    null,
  );
  const defaults = read.defaults;
  const observed = defaults?.project;
  const saved =
    defaults && confirmed && confirmed.revision > (observed?.revision ?? 0)
      ? confirmed
      : observed;
  const value =
    draft.value ??
    saved ??
    (defaults
      ? {
          roomId,
          revision: 0,
          enabled: true,
          budget: defaults.budget,
          participantAgentIds: defaults.participantAgentIds,
          firstAgentId: defaults.firstAgentId,
          completionMode: 'automatic' as const,
        }
      : null);
  useEffect(() => {
    setCompletionOpen(false);
  }, [value?.enabled]);
  const operation = useRecordedOperation(
    `project:${roomId}`,
    service,
    (receipt) => {
      const accepted = receipt.settings;
      if (accepted?.roomId === roomId) {
        setConfirmed((current) =>
          !current || accepted.revision > current.revision ? accepted : current,
        );
        if (canonicalJSON(draft.getValue()) === submitted.current)
          draft.setValue(null);
      }
      void read.retry();
    },
  );
  const submitted = useRef<string | undefined>(undefined);
  const revealInvalid = useRevealInvalidInDetails('.project-setting-section');
  const edit = (change: Partial<Settings>) => {
    if (value) draft.setValue({ ...value, ...change });
  };
  const rules = policies.filter(
    (p) => p.ownerUserId === user.id && p.enabled && p.mode === 'auto',
  );
  const github = value?.enabled ? value.githubDelivery : undefined;
  const repositories = useRead<{ repositories: GitHubRepository[] }>(
    github ? '/github-repositories' : null,
  );
  const sources = useRead<{ sources: GitHubSource[] }>(
    github && rules.some((rule) => rule.sourceId !== 'room')
      ? `/rooms/${encodeURIComponent(roomId)}/github-sources`
      : null,
  );
  const selectedRule = rules.find((rule) => rule.id === value?.ruleId);
  const draftRecovery = (
    <DraftRecovery
      draft={draft}
      preview={(value) => JSON.stringify(value, null, 2)}
    />
  );
  const readError = read.error && (
    <p className="app-error" role="alert">
      {read.error}{' '}
      <Button onClick={() => void read.retry()}>Retry defaults</Button>
    </p>
  );
  if (!value || !draft.loaded)
    return (
      <div className="project-settings-placeholder">
        {draftRecovery}
        {readError}
        {operation.feedback}
        {!read.error && !draft.error && (
          <p role="status">Loading your Work defaults…</p>
        )}
      </div>
    );

  const useGitHub = Boolean(github || choosingGitHub);
  const repository = repositories.data?.repositories.find(
    (item) => item.id === github?.connectionId,
  );
  const repositoryReady =
    repository?.enabled &&
    repository.revision === github?.connectionRevision &&
    (github?.mode === 'pr' || Boolean(repository.ciWorkflowId));
  const currentRule = Boolean(
    selectedRule && selectedRule.revision === value.ruleRevision,
  );
  const ruleChanged = Boolean(value.ruleId && !currentRule);
  const deliveryIssue =
    useGitHub && value.completionMode === 'human'
      ? 'GitHub delivery requires automatic completion.'
      : useGitHub && !github
        ? 'Choose a repository or switch delivery to Room files.'
        : '';
  const savedConnectionIssue = Boolean(
    github && repositories.data && !repositoryReady,
  );
  const saveBlocked =
    operation.blocked ||
    Boolean(draft.error) ||
    !defaults ||
    (value.enabled &&
      (Boolean(deliveryIssue) ||
        Boolean(github && !repositoryReady) ||
        ruleChanged));
  const unsaved =
    draft.value !== null && canonicalJSON(value) !== canonicalJSON(saved);
  const canSave = !saveBlocked && (!saved || unsaved);
  const showScope = canSave && value.enabled;
  const saveStatus = showScope
    ? 'Applies to new Work in this Room.'
    : !operation.blocked &&
        !unsaved &&
        confirmed &&
        confirmed.revision === saved?.revision
      ? 'Defaults saved.'
      : '';
  const agents = value.participantAgentIds.flatMap((id) => {
    const agent = members.find((item) => item.id === id && item.enabled);
    return agent ? [agent] : [];
  });
  const unavailable = value.participantAgentIds.length - agents.length;
  return (
    <form
      className="work-item-form project-settings"
      aria-label="My Work defaults"
      onInvalid={revealInvalid}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        const frozen = { ...value };
        submitted.current = canonicalJSON(draft.getValue());
        void operation.run((requestId) =>
          request<Receipt>(`/rooms/${roomId}/project-settings`, {
            method: 'POST',
            json: { ...frozen, requestId },
          }),
        );
      }}
    >
      <div className="project-settings-content">
        <div className="project-settings-sheet">
          {draftRecovery}
          {readError}
          <fieldset
            disabled={operation.blocked}
            className="project-settings-fields"
          >
            <Checkbox
              label="Use my defaults"
              checked={value.enabled}
              disabled={Boolean(draft.error)}
              onChange={(event) => edit({ enabled: event.target.checked })}
            />
            {value.enabled ? (
              <div className="project-settings-sections">
                <DefaultSection
                  group={sectionGroup}
                  title="Execution"
                  keepValue
                  summary={
                    <>
                      <span>
                        {workAgentSummary(agents)}
                        {unavailable > 0 && ` · ${unavailable} unavailable`}
                      </span>
                      <span className="project-setting-context">
                        {defaults &&
                          `Up to ${defaults.execution.maxTurns} turns per session · `}
                        Team-visible draft
                      </span>
                    </>
                  }
                >
                  <WorkParticipants
                    members={members}
                    selected={value.participantAgentIds}
                    firstAgentId={value.firstAgentId}
                    onChange={(ids) =>
                      edit({
                        participantAgentIds: ids,
                        firstAgentId: ids.includes(value.firstAgentId)
                          ? value.firstAgentId
                          : (ids[0] ?? ''),
                      })
                    }
                    onFirstChange={(id) => edit({ firstAgentId: id })}
                  />
                  {value.participantAgentIds.length > 8 && (
                    <p className="app-error" role="alert">
                      Choose at most eight Agents.
                    </p>
                  )}
                </DefaultSection>
                <ProjectDeliverySection
                  group={sectionGroup}
                  value={value}
                  members={members}
                  rules={rules}
                  selectedRule={selectedRule}
                  currentRule={currentRule}
                  ruleChanged={ruleChanged}
                  useGitHub={useGitHub}
                  github={github}
                  repository={repository}
                  repositoriesLoaded={Boolean(repositories.data)}
                  repositoriesError={repositories.error}
                  sources={sources.data?.sources}
                  sourcesError={sources.error}
                  completionOpen={completionOpen}
                  deliveryIssue={deliveryIssue}
                  savedConnectionIssue={savedConnectionIssue}
                  onOpenChange={setCompletionOpen}
                  onChoosingGitHubChange={setChoosingGitHub}
                  onEdit={edit}
                  onRetryRepositories={() => void repositories.refresh()}
                  onRetrySources={() => void sources.refresh()}
                />
                <DefaultSection
                  group={sectionGroup}
                  title="Allowance"
                  summary={`${value.budget.maxModelRequests} model requests total per Work`}
                >
                  <WorkBudgetEditor
                    label="Total per Work"
                    value={value.budget}
                    onChange={(budget) => edit({ budget })}
                  />
                </DefaultSection>
              </div>
            ) : (
              <p className="project-settings-muted" role="status">
                {saved?.enabled === false
                  ? 'New Work uses Room defaults.'
                  : 'Save to use Room defaults for new Work.'}
              </p>
            )}
          </fieldset>
          {draft.value && saved && draft.value.revision !== saved.revision && (
            <p className="app-error" role="alert">
              Work defaults changed. Your draft is preserved.{' '}
              <Button onClick={() => draft.setValue(saved)}>
                Use current settings
              </Button>
            </p>
          )}
        </div>
      </div>
      <footer className="project-settings-footer">
        <div className="project-settings-sheet">
          {operation.feedback}
          <div className="project-settings-save-row">
            <p id={scopeId} className="project-settings-muted" role="status">
              {saveStatus}
            </p>
            <Button
              primary={canSave}
              type="submit"
              disabled={!canSave}
              aria-describedby={showScope ? scopeId : undefined}
            >
              Save defaults
            </Button>
          </div>
        </div>
      </footer>
    </form>
  );
}
