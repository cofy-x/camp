import { useWorkFieldFocus } from './useWorkFieldFocus';
import { GitHubDeliverySummary } from '../github-delivery/GitHubDeliverySummary';
import { useId, useRef, useState } from 'react';
import { Button, Checkbox, Radio } from '@cofy-x/camp-platinum';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import { useGlobalWorkDraft } from './GlobalWorkDraft';
import { useAccount } from '../../team/AuthContext';
import { DraftRecovery } from '../../team/DraftRecovery';
import type { Agent, Message } from '../workspace/api';
import type { WorkSource } from '../source-events/api';
import type { AutomationPolicy } from '../automation/api';
import { useWorkItemOperation } from './useWorkItemOperation';
import { WorkCreationOptions } from './WorkCreationOptions';
import {
  WorkGrant,
  WorkSetupNotice,
  workStartBlock,
  type WorkAvailability,
} from './WorkGrant';
import { useWorkDefaults } from './useWorkDefaults';
import { useWorkExecution } from './useWorkExecution';
import {
  recordingInput,
  matchesCreationDraft,
  matchesWorkDefaults,
  workDefaultsFields,
  type CreationDraft,
  type CreateDraft,
} from './creationDraft';
import type { WorkItem } from './api';
import { utcDateTime, workParticipants } from './workSettings';
import './new-work.css';

interface FormProps {
  roomId: string;
  globalDraft?: boolean;
  compact?: boolean;
  assignedAgentId?: string;
  contextReady?: boolean;
  members: Agent[];
  policies: AutomationPolicy[];
  sourceEvent?: WorkSource;
  sourceMessage?: Message;
  availability?: WorkAvailability;
  onCreated: (item: WorkItem, fromRoom: string) => void;
}

export function WorkItemForm(props: FormProps) {
  if (props.globalDraft) return <GlobalForm {...props} />;
  const scope = props.sourceMessage?.id ?? props.sourceEvent?.id ?? 'manual';
  const draftKey = `work-item-create:${props.roomId}:${scope}`;
  return <ScopedForm key={draftKey} {...props} draftKey={draftKey} />;
}

function GlobalForm(props: FormProps) {
  const draft = useGlobalWorkDraft();
  return <WorkFields {...props} draft={draft} />;
}

function ScopedForm({ draftKey, ...props }: FormProps & { draftKey: string }) {
  const draft = usePrivateDraft<CreationDraft>('conversation', draftKey, null);
  return <WorkFields {...props} draft={draft} />;
}

function WorkFields({
  draft,
  roomId,
  globalDraft = false,
  compact = false,
  assignedAgentId,
  contextReady = true,
  members,
  policies,
  sourceEvent,
  sourceMessage,
  availability,
  onCreated,
}: FormProps & { draft: ReturnType<typeof useGlobalWorkDraft> }) {
  const { user } = useAccount();
  const goalId = useId();
  const startNoticeId = useId();
  const recordNoticeId = useId();
  const settingsModeId = useId();
  const revealingInvalid = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const collapsed = compact && !expanded;
  const [githubDestinationRoom, setGitHubDestinationRoom] = useState<string>();
  const [deliveryReady, setDeliveryReady] = useState(false);
  const scope = sourceMessage?.id ?? sourceEvent?.id ?? 'manual';
  const draftRoom = globalDraft ? '' : roomId;
  const unassigned = draft.value && 'rooms' in draft.value ? draft.value : null;
  const saved = globalDraft
    ? unassigned?.rooms[roomId]
    : draft.value && !('rooms' in draft.value)
      ? draft.value
      : null;
  // Getting Ready proposes a participant once. Subsequent edits, including
  // clearing delegation, belong to the draft and must survive revalidation.
  const [edited, setEdited] = useState(false);
  const assignedAgent = edited ? undefined : assignedAgentId;
  const initial = {
    delegate: Boolean(sourceEvent?.githubEventId),
    completionMode: 'automatic' as const,
    completionCriteria: '',
    evidenceIds: sourceEvent ? [sourceEvent.id] : [],
    policyId: '',
    follow: Boolean(sourceMessage || sourceEvent),
  };
  const baseValues: CreateDraft = {
    ...(saved ?? initial),
    ...(assignedAgent
      ? {
          delegate: true,
          participantAgentIds: [assignedAgent],
          firstAgentId: assignedAgent,
          projectDefaultsPending: false,
        }
      : {}),
    goal:
      draft.value?.goal ??
      (sourceMessage?.content
        ? sourceMessage.content
            .replace(/^\s*#{1,6}\s+/gm, '')
            .replace(/\*\*([^*\n]+)\*\*/g, '$1')
            .replace(/`([^`\n]+)`/g, '$1')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
        : undefined) ??
      sourceEvent?.preview ??
      '',
  };
  const delegating = !collapsed && Boolean(baseValues.delegate);
  const settings = useWorkDefaults(
    roomId,
    baseValues.policyId,
    delegating && contextReady && draft.loaded,
  );
  const defaults = delegating ? settings.defaults : null;
  const project = defaults?.project?.enabled ? defaults.project : undefined;
  const applyProject = saved ? saved.projectDefaultsPending : !assignedAgent;
  const values: CreateDraft = {
    ...baseValues,
    ...(applyProject && project
      ? {
          ...workDefaultsFields(project),
          projectRevision: project.revision,
        }
      : {}),
  };
  const usesProject = Boolean(
    project &&
    values.projectRevision === project.revision &&
    matchesWorkDefaults(values, project),
  );
  const staleProject = Boolean(
    values.projectRevision &&
    defaults &&
    values.projectRevision !== project?.revision,
  );
  const useGitHub =
    Boolean(values.githubDelivery) || githubDestinationRoom === roomId;
  const incompleteGitHub = useGitHub && !values.githubDelivery;
  const { participants, first } = workParticipants(values, defaults);
  const operation = useWorkItemOperation(
    `create:${draftRoom}:${scope}`,
    (item, _request, fromRoom) => onCreated(item, fromRoom ?? item.roomId),
    async (item, { draftSnapshot }) => {
      if (!draft.loaded) return false;
      // Only clear the private draft that supplied this request. A newer draft
      // selected through conflict recovery belongs to its own future work.
      const current = draft.getValue();
      if (current && matchesCreationDraft(current, draftSnapshot)) {
        if ('rooms' in current && roomId && roomId !== item.roomId) {
          const rooms = { ...current.rooms };
          delete rooms[item.roomId];
          draft.setValue({ ...current, rooms });
        } else draft.setValue(null);
      }
      return draft.flush();
    },
    roomId,
  );
  const delegated = policies.filter(
    (policy) =>
      policy.enabled &&
      policy.mode === 'auto' &&
      policy.ownerUserId === user.id,
  );
  const selectedPolicy = delegated.find(
    (policy) => policy.id === values.policyId,
  );
  const invalidDelivery =
    Boolean(values.githubDelivery) &&
    (!deliveryReady ||
      values.completionMode !== 'automatic' ||
      !values.githubDelivery?.baseBranch.trim() ||
      (values.githubDelivery?.mode === 'release' &&
        !values.githubDelivery.tag?.trim() &&
        !values.githubDelivery.versionLine?.trim()));
  const disabled = operation.blocked || !draft.loaded || Boolean(draft.error);
  const goalField = useWorkFieldFocus(!compact && !disabled);
  const invalidParticipants =
    !participants.length ||
    participants.some(
      (id) => !members.some((agent) => agent.id === id && agent.enabled),
    );
  const execution = useWorkExecution(
    roomId,
    participants,
    values.completionMode,
    delegating &&
      contextReady &&
      Boolean(defaults) &&
      !invalidParticipants &&
      availability?.available !== false,
  );
  const canRecord = Boolean(
    !collapsed &&
    !disabled &&
    roomId &&
    values.goal.trim() &&
    (!delegating ||
      (contextReady &&
        defaults &&
        !settings.error &&
        !staleProject &&
        !incompleteGitHub &&
        !invalidDelivery &&
        (!values.policyId || selectedPolicy))),
  );
  const canStart =
    delegating &&
    canRecord &&
    execution.ready &&
    availability?.available !== false;
  const blockedStart =
    delegating && roomId && contextReady
      ? workStartBlock(members, availability)
      : undefined;
  const showStartNotice = Boolean(
    blockedStart || execution.issue || execution.error,
  );
  const followLabel =
    sourceMessage || sourceEvent?.sourceId === 'room'
      ? 'Follow replies'
      : 'Follow this conversation';

  function edit(change: Partial<CreateDraft>) {
    setEdited(true);
    const next = {
      ...values,
      ...change,
      projectDefaultsPending: !defaults && applyProject,
    };
    if (globalDraft) {
      const { goal, ...roomValues } = next;
      draft.setValue({
        goal,
        rooms: {
          ...unassigned?.rooms,
          ...(roomId ? { [roomId]: roomValues } : {}),
        },
      });
    } else draft.setValue(next);
  }

  function usePersonalDefaults() {
    if (!project) return;
    edit({
      ...workDefaultsFields(project),
      projectRevision: project.revision,
      customDefaults: staleProject
        ? values.customDefaults
        : workDefaultsFields(values),
    });
    setGitHubDestinationRoom(undefined);
  }

  function customizeWork() {
    edit({
      ...(usesProject ? values.customDefaults : undefined),
      projectRevision: undefined,
      customDefaults: undefined,
    });
    setGitHubDestinationRoom(undefined);
  }

  function setDeliveryDestination(github: boolean) {
    setGitHubDestinationRoom(github ? roomId : undefined);
    if (!github && values.githubDelivery) edit({ githubDelivery: undefined });
  }

  function create(start: boolean) {
    if (!(start ? canStart : canRecord)) return;
    const input = recordingInput(values, sourceMessage?.id, sourceEvent?.id);
    if (delegating) {
      Object.assign(input, {
        start,
        githubEventId: start ? sourceEvent?.githubEventId : undefined,
        completionMode: values.completionMode,
        githubDelivery: values.githubDelivery,
        projectRevision: usesProject ? values.projectRevision : undefined,
        policyId: values.policyId,
        policyRevision: values.policyId ? selectedPolicy?.revision : undefined,
        budget: values.budget ?? defaults?.budget,
        expiresAt: values.expiryEdited
          ? utcDateTime(values.expiresAt ?? '')
          : (values.expiresAt ?? defaults?.expiresAt),
        participantAgentIds: start ? participants : undefined,
        firstAgentId: start ? first : undefined,
      });
    }
    void operation.create(roomId, input, JSON.stringify(draft.getValue()));
  }

  return (
    <form
      className="work-item-form new-work-form"
      data-compact={compact || undefined}
      data-delegating={delegating || undefined}
      data-collapsed={collapsed || undefined}
      aria-label="New work"
      onInvalid={(event) => {
        const field = event.target;
        if (revealingInvalid.current || !(field instanceof HTMLElement)) return;
        const section = field.closest<HTMLDetailsElement>(
          '.work-creation-option-section',
        );
        if (!section) return;
        revealingInvalid.current = true;
        section.open = true;
        requestAnimationFrame(() => {
          revealingInvalid.current = false;
          if (field.isConnected && section.open) field.focus();
        });
      }}
      onSubmit={(event) => {
        event.preventDefault();
        create(delegating);
      }}
    >
      <DraftRecovery draft={draft} preview={(value) => value?.goal ?? ''} />
      <fieldset disabled={disabled} className="work-creation-goal">
        <div className="new-work-goal">
          <label
            htmlFor={goalId}
            className={compact ? 'visually-hidden' : undefined}
          >
            What needs to happen?
          </label>
          <textarea
            id={goalId}
            className="p9-field"
            rows={compact ? 1 : 3}
            placeholder={compact ? 'What needs to happen?' : undefined}
            required
            maxLength={16000}
            ref={goalField}
            onFocus={compact ? () => setExpanded(true) : undefined}
            value={values.goal}
            onChange={(event) => edit({ goal: event.target.value })}
          />
        </div>
        {(sourceMessage || sourceEvent) && (
          <div className="work-item-context">
            <details>
              <summary>
                {sourceMessage
                  ? `From ${sourceMessage.authorName}`
                  : 'Original context'}
              </summary>
              <p>
                {sourceMessage?.content ??
                  sourceEvent?.content ??
                  sourceEvent?.preview}
              </p>
            </details>
            {sourceEvent?.githubEventId && (
              <p>
                {delegating
                  ? 'Starting this work accepts the GitHub event. Saving for later leaves it pending.'
                  : 'Tracking alone leaves this GitHub event pending.'}
              </p>
            )}
            <Checkbox
              label={followLabel}
              checked={values.follow ?? false}
              onChange={(event) => edit({ follow: event.target.checked })}
            />
          </div>
        )}
        {!collapsed && roomId && (
          <Checkbox
            label="Delegate to AI"
            checked={delegating}
            onChange={(event) => edit({ delegate: event.target.checked })}
          />
        )}
      </fieldset>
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
                onChange={usePersonalDefaults}
              />
              <Radio
                name={settingsModeId}
                label="This Work only"
                checked={!usesProject}
                onChange={customizeWork}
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
            onChange={(participantAgentIds) => edit({ participantAgentIds })}
            onFirstChange={(firstAgentId) => edit({ firstAgentId })}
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
              onReady={setDeliveryReady}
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
        !settings.error && (
          <p className="app-error" role="alert">
            The saved follow-up rule is unavailable.{' '}
            <Button disabled={disabled} onClick={() => edit({ policyId: '' })}>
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
          <Button onClick={usePersonalDefaults}>Use current defaults</Button>{' '}
          <Button onClick={customizeWork}>
            Keep these choices for this Work
          </Button>
        </p>
      )}
      {staleProject && !project && (
        <p role="alert" className="app-error">
          Work defaults are disabled. Your goal and choices are preserved.{' '}
          <Button onClick={customizeWork}>
            Keep these choices for this Work
          </Button>
        </p>
      )}
      {delegating &&
        roomId &&
        (!contextReady || !defaults) &&
        !settings.error && <p role="status">Loading work settings…</p>}
      {delegating && settings.error && (
        <p className="app-error" role="alert">
          {settings.error}{' '}
          <Button onClick={() => void settings.retry()}>
            Retry work settings
          </Button>
          {values.policyId && (
            <Button onClick={() => edit({ policyId: '' })}>
              Clear follow-up rule
            </Button>
          )}
        </p>
      )}
      {!collapsed && roomId && (
        <WorkCreationOptions
          delegating={delegating}
          key={roomId}
          values={values}
          roomId={roomId}
          defaults={defaults}
          delegated={delegated}
          custom={!usesProject && !staleProject}
          disabled={disabled || (delegating && !defaults)}
          useGitHub={useGitHub}
          onDeliveryDestinationChange={setDeliveryDestination}
          onChange={edit}
        />
      )}
      {operation.feedback}
      {!collapsed && (
        <footer className="work-create-actions">
          {!roomId && <span>Choose a Room to continue.</span>}
          {roomId && !delegating && !sourceMessage && !sourceEvent && (
            <span>
              For recurring AI work, choose Keep track, then Schedule AI.
            </span>
          )}
          {delegating && (
            <span id={recordNoticeId}>
              {values.policyId
                ? 'Keep track allows this rule to start future work automatically.'
                : 'Keep track saves the goal without starting an Agent.'}
            </span>
          )}
          <div className="app-actions">
            {compact && (
              <Button
                variant="text"
                disabled={disabled}
                onClick={() => setExpanded(false)}
              >
                Collapse
              </Button>
            )}
            <Button
              type={delegating ? 'button' : 'submit'}
              primary={!delegating || showStartNotice}
              disabled={!canRecord}
              aria-describedby={delegating ? recordNoticeId : undefined}
              onClick={
                delegating
                  ? (event) => {
                      if (event.currentTarget.form?.reportValidity())
                        create(false);
                    }
                  : undefined
              }
            >
              {operation.busy && !delegating ? 'Saving…' : 'Keep track'}
            </Button>
            {delegating && (
              <Button
                type="submit"
                primary={!showStartNotice}
                disabled={!canStart}
                aria-describedby={showStartNotice ? startNoticeId : undefined}
              >
                {operation.busy ? 'Saving…' : 'Start work'}
              </Button>
            )}
          </div>
        </footer>
      )}
    </form>
  );
}
