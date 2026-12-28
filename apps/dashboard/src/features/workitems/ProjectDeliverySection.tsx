import type { ReactNode } from 'react';
import { Button, Select } from '@cofy-x/camp-platinum';
import type { AutomationPolicy } from '../automation/api';
import type { GitHubSource } from '../github/api';
import type {
  GitHubDeliverySpec,
  GitHubRepository,
} from '../github-delivery/api';
import { GitHubDeliveryChooser } from '../github-delivery/GitHubDeliveryChooser';
import type { Agent } from '../workspace/api';
import type { ProjectSettings as Settings } from './api';

export const completionLabels = {
  automatic: 'When the goal is met',
  human: "I'll confirm",
};

export function DefaultSection({
  group,
  title,
  summary,
  children,
  keepValue = false,
  onOpenChange,
}: {
  group: string;
  title: string;
  summary: ReactNode;
  children: ReactNode;
  keepValue?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <details
      name={group}
      className="project-setting-section"
      data-keep-value={keepValue}
      onToggle={(event) => {
        if (event.target === event.currentTarget)
          onOpenChange?.(event.currentTarget.open);
      }}
    >
      <summary>
        <span className="project-setting-title">{title}</span>
        <span className="project-setting-value">{summary}</span>
      </summary>
      <div className="project-setting-controls">{children}</div>
    </details>
  );
}

export function deliverySummary(
  value: GitHubDeliverySpec,
  repository?: GitHubRepository,
) {
  const destination = repository
    ? `${repository.private ? 'Private' : 'Public'} ${repository.repository}`
    : 'GitHub repository';
  const action =
    value.mode === 'pr'
      ? 'Open pull request'
      : value.mode === 'merge'
        ? 'Merge after CI'
        : `Merge and release ${value.versionLine ? `${value.versionLine}.x from package.json` : (value.tag ?? '')} after CI`;
  return `${destination} · ${value.baseBranch} · ${action}${value.maxRepairs ? ` · Up to ${value.maxRepairs} automatic repair${value.maxRepairs === 1 ? '' : 's'}` : ''}`;
}

export function ruleSourceLabel(
  rule: AutomationPolicy,
  sources: GitHubSource[] = [],
) {
  if (rule.sourceId === 'room') return 'Room discussion';
  const source = sources.find((item) => item.id === rule.sourceId);
  if (!source) return 'External event source';
  return source.enabled ? source.repository : `${source.repository} (disabled)`;
}

export function ProjectDeliverySection({
  group,
  value,
  members,
  rules,
  selectedRule,
  currentRule,
  ruleChanged,
  useGitHub,
  github,
  repository,
  repositoriesLoaded,
  repositoriesError,
  sources,
  sourcesError,
  completionOpen,
  deliveryIssue,
  savedConnectionIssue,
  onOpenChange,
  onChoosingGitHubChange,
  onEdit,
  onRetryRepositories,
  onRetrySources,
}: {
  group: string;
  value: Settings;
  members: Agent[];
  rules: AutomationPolicy[];
  selectedRule?: AutomationPolicy;
  currentRule: boolean;
  ruleChanged: boolean;
  useGitHub: boolean;
  github?: GitHubDeliverySpec;
  repository?: GitHubRepository;
  repositoriesLoaded: boolean;
  repositoriesError: string;
  sources?: GitHubSource[];
  sourcesError: string;
  completionOpen: boolean;
  deliveryIssue: string;
  savedConnectionIssue: boolean;
  onOpenChange: (open: boolean) => void;
  onChoosingGitHubChange: (next: boolean) => void;
  onEdit: (change: Partial<Settings>) => void;
  onRetryRepositories: () => void;
  onRetrySources: () => void;
}) {
  return (
    <>
      <DefaultSection
        group={group}
        title="Delivery"
        onOpenChange={onOpenChange}
        summary={
          <>
            <span>
              {completionLabels[value.completionMode]} ·{' '}
              {github
                ? deliverySummary(github, repository)
                : useGitHub
                  ? 'Choose a GitHub repository'
                  : 'Room files'}
            </span>
            {selectedRule && currentRule && (
              <span className="project-setting-context">
                Automatic delivery from {ruleSourceLabel(selectedRule, sources)}
              </span>
            )}
          </>
        }
      >
        <div className="project-settings-completion-fields">
          <Select
            label="Completion"
            value={value.completionMode}
            onChange={(event) =>
              onEdit({
                completionMode: event.target
                  .value as Settings['completionMode'],
              })
            }
          >
            <option value="automatic">{completionLabels.automatic}</option>
            <option value="human">{completionLabels.human}</option>
          </Select>
          <Select
            label="Destination"
            value={useGitHub ? 'github' : 'room'}
            onChange={(event) => {
              const nextGitHub = event.target.value === 'github';
              onChoosingGitHubChange(nextGitHub);
              if (!nextGitHub && (github || value.ruleId))
                onEdit({
                  githubDelivery: undefined,
                  ruleId: '',
                  ruleRevision: undefined,
                });
            }}
          >
            <option value="room">Room files</option>
            <option value="github">GitHub</option>
          </Select>
        </div>
        {useGitHub && (completionOpen || github) && (
          <GitHubDeliveryChooser
            value={github}
            onChange={(githubDelivery) =>
              onEdit({
                githubDelivery,
                ...(!githubDelivery
                  ? { ruleId: '', ruleRevision: undefined }
                  : {}),
              })
            }
          />
        )}
        {github && (rules.length > 0 || value.ruleId) && (
          <Select
            label="Allow delivery from this rule"
            value={ruleChanged ? 'saved-rule' : (value.ruleId ?? '')}
            onChange={(event) => {
              const rule = rules.find((item) => item.id === event.target.value);
              onEdit({
                ruleId: rule?.id ?? '',
                ruleRevision: rule?.revision,
              });
            }}
          >
            <option value="">Only work I start</option>
            {rules.map((rule) => (
              <option
                key={rule.id}
                value={rule.id}
                disabled={rule.sourceId !== 'room' && !sources}
              >
                {ruleSourceLabel(rule, sources)}
              </option>
            ))}
            {ruleChanged && (
              <option value="saved-rule" disabled>
                {selectedRule ? 'Saved rule changed' : 'Saved rule unavailable'}
              </option>
            )}
          </Select>
        )}
        {value.ruleId && (
          <p>
            Future matching events may execute and deliver within this rule’s
            existing limits.
          </p>
        )}
        {selectedRule && (
          <details className="p9-disclosure">
            <summary>Rule scope</summary>
            <p>
              {selectedRule.participantAgentIds
                .map(
                  (id) =>
                    members.find((member) => member.id === id)?.name ??
                    'Unavailable Agent',
                )
                .join(', ')}{' '}
              · {selectedRule.maxTurns} turns · {selectedRule.maxModelRequests}{' '}
              requests per task · {selectedRule.dailyTasks} tasks per day
            </p>
            <pre>{selectedRule.rules}</pre>
          </details>
        )}
      </DefaultSection>
      <div className="project-settings-delivery-issues">
        {deliveryIssue && (
          <p className="app-error" role="alert">
            {deliveryIssue}
          </p>
        )}
        {repositoriesError ? (
          <p className="app-error" role="alert">
            {repositoriesError}{' '}
            <Button onClick={onRetryRepositories}>Retry repositories</Button>
          </p>
        ) : savedConnectionIssue ? (
          <p className="app-error" role="alert">
            Review the repository connection under Delivery.
          </p>
        ) : github && !repositoriesLoaded ? (
          <p role="status">Checking delivery settings…</p>
        ) : null}
        {sourcesError && (
          <p className="app-error" role="alert">
            {sourcesError}{' '}
            <Button onClick={onRetrySources}>Retry source names</Button>
          </p>
        )}
        {ruleChanged && (
          <p className="app-error" role="alert">
            Review the saved rule or choose Only work I start.
          </p>
        )}
      </div>
    </>
  );
}
