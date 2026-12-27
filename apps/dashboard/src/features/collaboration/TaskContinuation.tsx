import { Button, Checkbox, Select } from '@cofy-x/camp-platinum';
import type { Task, TaskRecoveryRun } from './api';
import type { useTaskController } from './useTaskController';

type SelectionProps = {
  controller: ReturnType<typeof useTaskController>;
  mutationLocked: boolean;
};

type ContinuationProps = SelectionProps & {
  task: Task;
  invalidStartingFiles: boolean;
};

export function TaskRecoveryFiles({
  saved,
  selected,
  onReview,
  onChoose,
}: {
  saved: TaskRecoveryRun;
  selected: boolean;
  onReview: () => void;
  onChoose?: (runId: string) => void;
}) {
  return (
    <section
      className="collaboration-recovery"
      aria-label="Saved files from the last attempt"
    >
      <h3>
        {saved.agentName} saved changes to {saved.fileCount}{' '}
        {saved.fileCount === 1 ? 'file' : 'files'}
      </h3>
      <p>
        {!saved.reviewPath && 'Only file deletions were captured. '}
        {selected
          ? 'Selected as starting files. Checks have not passed; Room files stay unchanged.'
          : 'These partial changes are separate from the task draft. They have not passed checks.'}
      </p>
      <div className="app-actions collaboration-actions">
        <Button type="button" onClick={onReview}>
          {saved.reviewPath ? 'Review Saved Files' : 'Inspect Deletions'}
        </Button>
        {onChoose && (
          <Button type="button" onClick={() => onChoose(saved.runId)}>
            Use Saved Files…
          </Button>
        )}
      </div>
    </section>
  );
}

// The parent keeps one controller for all inputs and the original retry receipt.
export function TaskContinuation({
  controller,
  task,
  scheduled,
  mutationLocked,
  invalidStartingFiles,
}: ContinuationProps & { scheduled: boolean }) {
  return (
    <fieldset className="collaboration-form" disabled={mutationLocked}>
      <legend>Continue work</legend>
      <p className="collaboration-budget">
        Used {task.turnsUsed} of {task.maxTurns} turns and{' '}
        {task.modelRequestsUsed} of {task.maxModelRequests} model requests.
      </p>
      <StartingFiles
        controller={controller}
        mutationLocked={mutationLocked}
        invalidStartingFiles={invalidStartingFiles}
      />
      {!scheduled && (
        <ContinuationSettings
          controller={controller}
          task={task}
          mutationLocked={mutationLocked}
        />
      )}
    </fieldset>
  );
}

function ContinuationSettings({
  controller,
  task,
  mutationLocked,
}: SelectionProps & { task: Task }) {
  const {
    setAgentId,
    refreshRoutes,
    setRefreshRoutes,
    refreshModelSettings,
    setRefreshModelSettings,
    addTurns,
    setAddTurns,
    addModelRequests,
    setAddModelRequests,
    nextAgents,
    nextAgentId,
  } = controller;
  return (
    <>
      <Select
        label="Next Agent"
        value={
          nextAgents.some((agent) => agent.id === nextAgentId)
            ? nextAgentId
            : ''
        }
        disabled={mutationLocked}
        onChange={(event) => setAgentId(event.target.value)}
      >
        <option value="" disabled>
          Choose an Agent
        </option>
        {nextAgents.map((agent) => (
          <option key={agent.id} value={agent.id}>
            {agent.name}
          </option>
        ))}
      </Select>
      <div className="collaboration-limits">
        <label>
          Additional turns
          <input
            className="p9-field"
            type="number"
            min={0}
            max={24}
            value={addTurns}
            onChange={(event) => setAddTurns(Number(event.target.value))}
          />
        </label>
        <label>
          Additional model requests
          <input
            className="p9-field"
            type="number"
            min={0}
            max={96}
            value={addModelRequests}
            onChange={(event) =>
              setAddModelRequests(Number(event.target.value))
            }
          />
        </label>
      </div>
      <Checkbox
        label="Use current model settings"
        checked={refreshModelSettings}
        disabled={mutationLocked || Boolean(task.activeRunId)}
        onChange={(event) => setRefreshModelSettings(event.target.checked)}
      />
      {refreshModelSettings && (
        <p className="workspace-description">
          New work uses the current model, reasoning and per-request limits.
          Earlier executions keep their settings.
        </p>
      )}
      <Checkbox
        label="Change participants or Runners"
        checked={refreshRoutes}
        disabled={mutationLocked || Boolean(task.activeRunId)}
        onChange={(event) => setRefreshRoutes(event.target.checked)}
      />
      {task.activeRunId && (
        <p>
          Wait for the current turn to finish before changing participants or
          Runners.
        </p>
      )}
      {refreshRoutes && (
        <ParticipantSelection
          controller={controller}
          mutationLocked={mutationLocked}
        />
      )}
    </>
  );
}

function ParticipantSelection({ controller, mutationLocked }: SelectionProps) {
  const {
    setAgentId,
    setParticipantIds,
    roomAgents,
    membersError,
    retryMembers,
    selectedParticipantIds,
    nextAgentId,
    invalidParticipants,
    participantOptions,
  } = controller;
  const enabled = new Set(
    roomAgents?.filter((agent) => agent.enabled).map((agent) => agent.id),
  );

  function select(agentId: string, checked: boolean) {
    const next = checked
      ? [...selectedParticipantIds, agentId]
      : selectedParticipantIds.filter((id) => id !== agentId);
    setParticipantIds(next);
    if (!next.includes(nextAgentId))
      setAgentId(next.find((id) => enabled.has(id)) ?? '');
  }

  return (
    <div
      className="collaboration-participants"
      role="group"
      aria-label="Participants for future turns"
    >
      <p>
        Choose the Agents for future turns. Continuing records their current
        instructions and Runners. Saved task drafts stay available.
      </p>
      {!roomAgents && !membersError && (
        <p role="status">Loading Room Agents…</p>
      )}
      {membersError && (
        <p className="app-error" role="alert">
          {membersError}{' '}
          <Button
            type="button"
            disabled={mutationLocked}
            onClick={retryMembers}
          >
            Retry Agents
          </Button>
        </p>
      )}
      {roomAgents &&
        participantOptions.map((agent) => {
          const available = enabled.has(agent.id);
          const selected = selectedParticipantIds.includes(agent.id);
          return (
            <div className="collaboration-participant" key={agent.id}>
              <Checkbox
                label={agent.name}
                checked={selected}
                disabled={mutationLocked || (!available && !selected)}
                onChange={(event) => select(agent.id, event.target.checked)}
              />
              {!available && (
                <small>
                  No longer available in this Room. Remove this participant to
                  continue.
                </small>
              )}
            </div>
          );
        })}
      {roomAgents && invalidParticipants && (
        <p>
          Select available participants and a Next Agent from that selection.
        </p>
      )}
    </div>
  );
}

function StartingFiles({
  controller,
  mutationLocked,
  invalidStartingFiles,
}: Omit<ContinuationProps, 'task'>) {
  const { fromLatest, setFromLatest, fromRunId, setFromRunId, recoveryRun } =
    controller;
  return (
    <>
      <Select
        label="Starting files"
        autoFocus={Boolean(fromRunId) && !mutationLocked}
        value={fromRunId ? `run:${fromRunId}` : fromLatest ? 'latest' : 'draft'}
        disabled={mutationLocked}
        onChange={(event) => {
          setFromLatest(event.target.value === 'latest');
          setFromRunId(
            event.target.value.startsWith('run:')
              ? event.target.value.slice(4)
              : '',
          );
        }}
      >
        <option value="draft">Task draft</option>
        {recoveryRun && (
          <option value={`run:${recoveryRun.runId}`}>
            Saved work from last attempt
          </option>
        )}
        {fromRunId && recoveryRun?.runId !== fromRunId && (
          <option value={`run:${fromRunId}`} disabled>
            Saved work from selected attempt
          </option>
        )}
        <option value="latest">Latest Room files</option>
      </Select>
      {invalidStartingFiles && (
        <p className="app-error" role="alert">
          The selected saved work is no longer available. Choose starting files
          again.
        </p>
      )}
      {fromLatest && (
        <p>
          Start a new draft from current Room files. The previous task draft
          remains available as a reference; it will not overwrite or merge into
          the latest files automatically.
        </p>
      )}
    </>
  );
}
