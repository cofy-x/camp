import { useId, useRef, useState } from 'react';
import { Checkbox, Radio, Select } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { DraftRecovery } from '../../team/DraftRecovery';
import { useTeam } from '../../team/TeamContext';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import type { Agent, Room } from '../workspace/api';
import { automationApi, type AutomationPolicy } from './api';
import { CommentCredential } from './CommentCredential';
import { PolicyAllowance } from './PolicyAllowance';
import {
  policyInput,
  policyPreview,
  policyProblem,
  policySettings,
  reviewPolicy,
  stockNoteRules,
  stockNoteSettings,
  type PolicyChoices,
  type PolicyDraft,
  type PolicyProblem,
  type PolicySettings,
} from './policyDraft';
import { PolicyFooter } from './PolicyFooter';
import { PolicyReview } from './PolicyReview';
import { PolicySelection } from './PolicySelection';
import { RoomRuleBanner } from './RoomRuleBanner';
import { useAutomationOperation } from './useAutomationOperation';

export function PolicyEditor({
  room,
  active,
  sourceId,
  policy,
  members,
  onSaved,
  onEditingBlocked,
}: {
  room: Room;
  active: boolean;
  sourceId: string;
  policy?: AutomationPolicy;
  members: Agent[];
  onSaved: (policy: AutomationPolicy) => void;
  onEditingBlocked: () => void;
}) {
  const team = useTeam();
  const { user } = useAccount();
  const roomId = room.id;
  const writers = members.filter(
    (member) => member.enabled && member.access === 'write',
  );
  const writer =
    writers.find((member) => member.id === room.defaultAgentId) ??
    (writers.length === 1 ? writers[0] : undefined);
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const problemId = useId();
  const rulesId = useId();
  const actorsId = useId();
  const modeName = useId();
  const draft = usePrivateDraft<PolicyDraft | null>(
    'conversation',
    `automation-policy-edit:${roomId}:${sourceId}`,
    null,
  );
  const saved = policySettings(policy);
  const revision = policy?.revision ?? 0;
  const values = draft.value?.values ?? saved;
  const input = policyInput(values);
  const operation = useAutomationOperation(
    `policy:${roomId}:${sourceId}`,
    (receipt) => {
      if (receipt.policy) onSaved(receipt.policy);
      draft.setValue(null, { keepSavedOnConflict: true });
    },
  );
  const disabled = operation.blocked || !draft.loaded || Boolean(draft.error);
  const stock =
    sourceId === 'room' &&
    input.rules === stockNoteRules &&
    input.roomPostPrefix === 'STOCK:';
  const problem: PolicyProblem | null =
    policyProblem(
      input,
      new Set(
        members.filter((member) => member.enabled).map((member) => member.id),
      ),
    ) ??
    (stock &&
    input.enabled &&
    !writers.some((member) => member.id === input.firstAgentId)
      ? {
          field: 'participantAgentIds',
          message: 'Choose a write-enabled Agent for the note.',
        }
      : null);
  const canSave = !disabled && !problem && (!policy || draft.value !== null);

  function edit(change: Partial<PolicySettings>) {
    operation.clearFeedback();
    draft.setValue({
      revision,
      base: draft.value?.base ?? saved,
      values: { ...values, ...change },
    });
  }

  function selectAgents(ids: string[]) {
    edit({
      participantAgentIds: ids,
      firstAgentId: ids.includes(values.firstAgentId)
        ? values.firstAgentId
        : (ids[0] ?? ''),
    });
  }

  const memberChoices = team.members.map((member) => ({
    ...member,
    name:
      team.members.filter((other) => other.name === member.name).length > 1
        ? `${member.name} (@${member.username})`
        : member.name,
  }));
  const agentChoices = members.map((member) => ({
    ...member,
    name:
      members.filter((other) => other.name === member.name).length > 1
        ? `${member.name} (@${member.handle})`
        : member.name,
  }));
  const names = {
    agents: new Map(agentChoices.map(({ id, name }) => [id, name])),
    members:
      sourceId === 'room'
        ? new Map(memberChoices.map(({ id, name }) => [id, name]))
        : undefined,
  };

  // A notification may arrive before the write response. Resolve the receipt
  // before treating that notification as another writer's policy change.
  const [resolution, setResolution] = useState<{
    revision: number;
    draft: PolicyDraft;
    choices: PolicyChoices;
  }>();
  const choices =
    resolution?.revision === revision && resolution.draft === draft.value
      ? resolution.choices
      : {};
  const conflict =
    !disabled && draft.value && draft.value.revision !== revision
      ? draft.value
      : null;
  const review = conflict && reviewPolicy(conflict, saved, names, choices);

  return (
    <>
      {review && conflict ? (
        <PolicyReview
          original={conflict.revision}
          revision={revision}
          changes={review.changes}
          onChoose={(key, side) =>
            setResolution({
              revision,
              draft: conflict,
              choices: { ...choices, [key]: side },
            })
          }
        />
      ) : (
        <form
          ref={form}
          id={formId}
          className="automation-form automation-policy-form"
          aria-label="Automation policy"
          aria-busy={operation.busy}
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            void operation.run(async (requestId) => {
              const result = await automationApi.savePolicy(roomId, sourceId, {
                ...input,
                requestId,
                revision,
              });
              return { kind: 'policy', policy: result.policy };
            });
          }}
        >
          {!operation.blocked && (draft.error || draft.comparison) && (
            <fieldset
              className="automation-draft-recovery"
              aria-label="Private draft recovery"
            >
              <DraftRecovery
                draft={draft}
                preview={(value) => policyPreview(value, names)}
              />
            </fieldset>
          )}
          {sourceId === 'room' && (
            <RoomRuleBanner
              roomId={roomId}
              roomName={room.name}
              active={active}
              policy={policy}
              hasDraft={Boolean(draft.value)}
              stock={stock}
              values={values}
              enabled={input.enabled}
              disabled={disabled}
              firstAgentName={names.agents.get(values.firstAgentId)}
              onUseTemplate={() => edit(stockNoteSettings(user.id, writer?.id))}
            />
          )}
          <fieldset
            disabled={disabled}
            aria-label="Policy settings"
            className="automation-policy-core"
          >
            <fieldset className="automation-policy-mode">
              <legend>Automation mode</legend>
              <div className="automation-policy-mode-options">
                <Radio
                  name={modeName}
                  value="off"
                  label="Off"
                  checked={!input.enabled}
                  onChange={() =>
                    edit({
                      mode: input.mode === 'auto' ? 'off-auto' : 'off-observe',
                    })
                  }
                />
                <Radio
                  name={modeName}
                  value="observe"
                  label="Observe"
                  checked={values.mode === 'observe'}
                  onChange={() => edit({ mode: 'observe' })}
                />
                <Radio
                  name={modeName}
                  value="auto"
                  label="Auto"
                  checked={values.mode === 'auto'}
                  onChange={() => edit({ mode: 'auto' })}
                />
              </div>
            </fieldset>
            {input.enabled && (
              <p>
                {values.mode === 'observe'
                  ? 'Uses model requests to assess events. Starts no collaborations.'
                  : 'Matching requests can start collaborations and update Room files.'}
              </p>
            )}
            {sourceId === 'room' && (
              <label>
                Room post prefix (optional)
                <input
                  className="p9-field"
                  data-policy-field="roomPostPrefix"
                  maxLength={64}
                  value={values.roomPostPrefix ?? ''}
                  onChange={(event) =>
                    edit({ roomPostPrefix: event.target.value })
                  }
                />
                {input.roomPostPrefix && (
                  <small>
                    Only new top-level posts with this exact prefix start a
                    request. Replies stay with their thread.
                  </small>
                )}
              </label>
            )}
            <div className="automation-input">
              <label htmlFor={rulesId}>Rules</label>
              <textarea
                id={rulesId}
                data-policy-field="rules"
                className="p9-field"
                rows={3}
                maxLength={8192}
                required={input.enabled}
                value={values.rules}
                onChange={(event) => edit({ rules: event.target.value })}
              />
            </div>
          </fieldset>
          <fieldset
            disabled={disabled}
            className="automation-policy-participants"
          >
            {sourceId === 'room' ? (
              <PolicySelection
                field="actors"
                label="Allowed members"
                prompt="Choose members…"
                choices={memberChoices}
                selected={input.allowedActorIds}
                onChange={(ids) => edit({ actors: ids.join('\n') })}
                compact
              />
            ) : (
              <div className="automation-input">
                <label htmlFor={actorsId}>Allowed GitHub actor IDs</label>
                <textarea
                  id={actorsId}
                  data-policy-field="actors"
                  className="p9-field"
                  rows={2}
                  required={input.enabled}
                  value={values.actors}
                  placeholder="One numeric GitHub user ID per line"
                  onChange={(event) => edit({ actors: event.target.value })}
                />
              </div>
            )}
            <PolicySelection
              field="participantAgentIds"
              label="Participants (up to 8)"
              prompt="Choose participants…"
              choices={agentChoices}
              selected={values.participantAgentIds}
              onChange={selectAgents}
              max={8}
            />
            {!members.some((member) => member.enabled) && (
              <p>Add an Agent to this Room before enabling automation.</p>
            )}
            {(values.participantAgentIds.length > 1 ||
              (values.participantAgentIds.length === 1 &&
                values.participantAgentIds[0] !== values.firstAgentId)) && (
              <Select
                data-policy-field="firstAgentId"
                label="First Agent"
                value={
                  values.participantAgentIds.includes(values.firstAgentId)
                    ? values.firstAgentId
                    : ''
                }
                required={input.enabled}
                onChange={(event) => edit({ firstAgentId: event.target.value })}
              >
                <option value="">Choose an Agent</option>
                {agentChoices
                  .filter((member) =>
                    values.participantAgentIds.includes(member.id),
                  )
                  .map((member) => (
                    <option
                      key={member.id}
                      value={member.id}
                      disabled={!member.enabled}
                    >
                      {member.name}
                    </option>
                  ))}
              </Select>
            )}
          </fieldset>
          <PolicyAllowance
            values={values}
            enabled={input.enabled}
            disabled={disabled}
            edit={edit}
          />
          {sourceId !== 'room' && (
            <fieldset disabled={disabled}>
              <legend>GitHub conversation</legend>
              <Checkbox
                label="Allow answers to task questions"
                checked={values.allowAnswers}
                onChange={(event) =>
                  edit({ allowAnswers: event.target.checked })
                }
              />
              {values.allowAnswers && (
                <p>
                  Allowed actors can reply with /camp answer &lt;questionId&gt;
                  &lt;answer&gt; to the current question.
                </p>
              )}
              <Checkbox
                label="Post task questions and results as GitHub comments"
                checked={values.allowComments}
                onChange={(event) =>
                  edit({ allowComments: event.target.checked })
                }
              />
              {values.allowComments && !policy?.credentialConfigured && (
                <p>
                  Save this policy, then configure a comment credential below.
                </p>
              )}
            </fieldset>
          )}
        </form>
      )}
      {policy && sourceId !== 'room' && (
        <CommentCredential
          policy={policy}
          onSaved={onSaved}
          onEditingBlocked={onEditingBlocked}
        />
      )}
      <PolicyFooter
        form={form}
        formId={formId}
        problemId={problemId}
        review={review || null}
        revision={revision}
        saved={saved}
        recovering={operation.recovering}
        draftLoaded={draft.loaded}
        draftError={draft.error}
        hasDraft={Boolean(draft.value)}
        feedback={operation.feedback}
        problem={problem}
        disabled={disabled}
        canSave={canSave}
        busy={operation.busy}
        policy={policy}
        onApplyReview={(next) => {
          operation.clearFeedback();
          draft.setValue(next);
        }}
      />
    </>
  );
}
