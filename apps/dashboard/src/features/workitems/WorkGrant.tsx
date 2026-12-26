import { useId } from 'react';
import { Button, Checkbox, Select } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { useAccount } from '../../team/AuthContext';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import type { WorkItemDefaults } from './api';
import type { useWorkExecution } from './useWorkExecution';

interface WorkParticipantsProps {
  members: Agent[];
  selected: string[];
  firstAgentId: string;
  onChange: (ids: string[]) => void;
  onFirstChange: (id: string) => void;
  disabled?: boolean;
}

export function workAgentSummary(agents: Agent[]) {
  const labels = agents.map((agent) =>
    agents.length > 1
      ? `${agent.name} (${agent.access === 'write' ? 'edit' : 'read'})`
      : agent.name,
  );
  if (agents.length === 1)
    return `${labels[0]} · ${agents[0].access === 'write' ? 'May edit Room files' : 'Read access'}`;
  return labels.join(', ') || 'Choose an Agent';
}

export type WorkAvailability = Pick<WorkspaceStatus, 'available' | 'reason'> & {
  retry?: () => Promise<void>;
};

export function workStartBlock(
  members: Agent[],
  availability?: WorkAvailability,
) {
  if (availability?.available === false) return availability;
  if (!members.some((agent) => agent.enabled))
    return { available: false, reason: 'No available Agents in this Room.' };
}

export function WorkSetupNotice({
  roomId,
  blocked,
  id,
}: {
  roomId: string;
  blocked: WorkAvailability;
  id?: string;
}) {
  const { navigate } = useTeam();
  const { user } = useAccount();
  return (
    <div className="work-execution-notice app-error" role="alert" id={id}>
      <span>
        <strong>Start work unavailable.</strong> {blocked.reason}
      </span>
      {blocked.retry ? (
        <Button onClick={() => void blocked.retry?.()}>
          Retry availability
        </Button>
      ) : (
        user.role === 'admin' && (
          <Button
            onClick={() =>
              void navigate({ app: 'settings', section: 'readiness', roomId })
            }
          >
            Open Getting Ready
          </Button>
        )
      )}
    </div>
  );
}

export function WorkGrant({
  members,
  selected,
  limits,
  maxRequests,
  firstAgentId,
  onChange,
  onFirstChange,
  disabled = false,
  editable = true,
  showTotalAllowance = false,
  completionMode,
  execution,
  executionNoticeId,
}: WorkParticipantsProps & {
  limits: WorkItemDefaults['execution'];
  maxRequests: number;
  editable?: boolean;
  showTotalAllowance?: boolean;
  completionMode: 'automatic' | 'human' | undefined;
  execution?: ReturnType<typeof useWorkExecution>;
  executionNoticeId?: string;
}) {
  const summaryId = useId();
  const agents = selected.flatMap((id) => {
    const agent = members.find((agent) => agent.id === id);
    return agent ? [agent] : [];
  });
  const requests = Math.min(limits.maxModelRequests, maxRequests);
  return (
    <div className="work-grant">
      {editable ? (
        <details className="work-grant-agents">
          <summary aria-label="Change Agents" aria-describedby={summaryId}>
            <span className="work-grant-summary" id={summaryId}>
              {workAgentSummary(agents)}
            </span>
            <span className="work-grant-change">Change…</span>
          </summary>
          <WorkParticipants
            members={members}
            selected={selected}
            firstAgentId={firstAgentId}
            onChange={onChange}
            onFirstChange={onFirstChange}
            disabled={disabled}
          />
        </details>
      ) : (
        <div className="work-grant-summary">{workAgentSummary(agents)}</div>
      )}
      <p className="work-grant-limits">
        <span>
          Up to {limits.maxTurns} turns
          {(!showTotalAllowance || requests < maxRequests) &&
            ` · ${requests} model requests`}
          {showTotalAllowance && ' per session'}
        </span>
        {showTotalAllowance && <span>{maxRequests} model requests total</span>}
      </p>
      <p className="work-grant-effects">
        <span>Team-visible draft</span>
        <span>
          {completionMode === 'automatic'
            ? 'AI can mark this work complete'
            : "You'll confirm completion"}
        </span>
      </p>
      {execution && (
        <ExecutionNotice
          execution={execution}
          id={executionNoticeId}
          agentId={agents.length === 1 ? agents[0].id : undefined}
        />
      )}
      {selected.length > 8 && (
        <p className="app-error" role="alert">
          Choose at most eight Agents.
        </p>
      )}
    </div>
  );
}

export function WorkParticipants({
  members,
  selected,
  firstAgentId,
  onChange,
  onFirstChange,
  disabled = false,
}: WorkParticipantsProps) {
  return (
    <fieldset disabled={disabled} className="work-item-participants">
      {members
        .filter((agent) => agent.enabled)
        .map((agent) => (
          <Checkbox
            key={agent.id}
            label={agent.name}
            checked={selected.includes(agent.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...selected, agent.id]
                  : selected.filter((id) => id !== agent.id),
              )
            }
          />
        ))}
      {!members.some((agent) => agent.enabled) && (
        <p>No available Agents in this Room.</p>
      )}
      {selected
        .filter(
          (id) => !members.some((agent) => agent.id === id && agent.enabled),
        )
        .map((id) => (
          <Checkbox
            key={id}
            label={`${members.find((agent) => agent.id === id)?.name ?? id} · Unavailable`}
            checked
            onChange={() =>
              onChange(selected.filter((agentId) => agentId !== id))
            }
          />
        ))}
      {selected.length > 1 && (
        <Select
          label="First Agent"
          value={firstAgentId}
          onChange={(event) => onFirstChange(event.target.value)}
        >
          {selected.map((id) => (
            <option key={id} value={id}>
              {members.find((agent) => agent.id === id)?.name ?? id}
            </option>
          ))}
        </Select>
      )}
    </fieldset>
  );
}

function ExecutionNotice({
  execution,
  agentId,
  id,
}: {
  execution: ReturnType<typeof useWorkExecution>;
  agentId?: string;
  id?: string;
}) {
  const { navigate } = useTeam();
  if (execution.error)
    return (
      <p className="work-execution-notice app-error" role="alert" id={id}>
        <span>{execution.error}</span>
        <Button onClick={() => void execution.retry()}>
          Retry Runner check
        </Button>
      </p>
    );
  if (execution.issue) {
    const assign = execution.issue.code === 'runner_required';
    const agents = assign || execution.issue.code === 'agent_unavailable';
    return (
      <p className="work-execution-notice app-error" role="status" id={id}>
        <span>{execution.issue.message}</span>
        <Button
          onClick={() =>
            void navigate(
              agents ? { app: 'agents', agentId } : { app: 'runners' },
            )
          }
        >
          {assign ? 'Assign Runner…' : agents ? 'Open Agents' : 'Open Runners'}
        </Button>
      </p>
    );
  }
  if (execution.checking)
    return (
      <p className="work-execution-notice" role="status">
        Checking Runner access…
      </p>
    );
  return null;
}
