import { useId, useState } from 'react';
import { Checkbox } from '@cofy-x/camp-platinum';
import { stripMarkdownForGoal } from '../../shared/content/plainText';
import { useRevealInvalidInDetails } from '../../shared/hooks/useRevealInvalidInDetails';
import { useAccount } from '../../team/AuthContext';
import { DraftRecovery } from '../../team/DraftRecovery';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import type { AutomationPolicy } from '../automation/api';
import type { WorkSource } from '../source-events/api';
import type { Agent, Message } from '../workspace/api';
import type { WorkItem } from './api';
import {
  matchesCreationDraft,
  matchesWorkDefaults,
  recordingInput,
  workDefaultsFields,
  type CreateDraft,
  type CreationDraft,
} from './creationDraft';
import { useGlobalWorkDraft } from './GlobalWorkDraft';
import { useWorkDefaults } from './useWorkDefaults';
import { useWorkExecution } from './useWorkExecution';
import { useWorkFieldFocus } from './useWorkFieldFocus';
import { useWorkItemOperation } from './useWorkItemOperation';
import { WorkCreationOptions } from './WorkCreationOptions';
import { WorkDelegationSection } from './WorkDelegationSection';
import { WorkFormFooter } from './WorkFormFooter';
import { workStartBlock, type WorkAvailability } from './WorkGrant';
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
  const revealInvalid = useRevealInvalidInDetails(
    '.work-creation-option-section',
  );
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
        ? stripMarkdownForGoal(sourceMessage.content)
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
      onInvalid={revealInvalid}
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
      <WorkDelegationSection
        delegating={delegating}
        roomId={roomId}
        contextReady={contextReady}
        defaults={defaults}
        project={project}
        staleProject={staleProject}
        usesProject={usesProject}
        settingsModeId={settingsModeId}
        startNoticeId={startNoticeId}
        disabled={disabled}
        members={members}
        participants={participants}
        first={first}
        values={values}
        execution={execution}
        blockedStart={blockedStart}
        incompleteGitHub={incompleteGitHub}
        selectedPolicy={selectedPolicy}
        settingsError={settings.error}
        onRetrySettings={() => void settings.retry()}
        onUsePersonalDefaults={usePersonalDefaults}
        onCustomizeWork={customizeWork}
        onEdit={edit}
        onDeliveryReady={setDeliveryReady}
      />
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
        <WorkFormFooter
          roomId={roomId}
          delegating={delegating}
          hasSource={Boolean(sourceMessage || sourceEvent)}
          hasPolicy={Boolean(values.policyId)}
          recordNoticeId={recordNoticeId}
          startNoticeId={startNoticeId}
          showStartNotice={showStartNotice}
          compact={compact}
          disabled={disabled}
          canRecord={canRecord}
          canStart={canStart}
          busy={operation.busy}
          onCollapse={() => setExpanded(false)}
          onRecord={() => create(false)}
        />
      )}
    </form>
  );
}
