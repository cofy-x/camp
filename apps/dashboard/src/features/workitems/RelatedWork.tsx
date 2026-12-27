import { useId, useState } from 'react';
import { Button, Checkbox, Select } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import { DraftRecovery } from '../../team/DraftRecovery';
import type { Agent } from '../workspace/api';
import type { WorkItem } from './api';
import { useWorkItemOperation } from './useWorkItemOperation';

// Every follow-up has its own authorization and receipt. A review starts
// against pinned inputs. A related goal remains manual until delegated.
export function RelatedWork({
  item,
  members,
}: {
  item: WorkItem;
  members: Agent[];
}) {
  const team = useTeam();
  const id = useId();
  const [mode, setMode] = useState<'goal' | 'review' | ''>('');
  const [target, setTarget] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const draft = usePrivateDraft<{ goal: string } | null>(
    'conversation',
    `related-goal:${item.id}`,
    null,
  );
  const goal = draft.value?.goal ?? '';
  const operation = useWorkItemOperation(
    `related:${item.id}`,
    (created) => {
      void team.navigate({
        app: 'work',
        roomId: created.roomId,
        workItemId: created.id,
      });
    },
    async (_, { draftSnapshot }) => {
      if (draftSnapshot === undefined) return true;
      if (!draft.loaded) return false;
      if (draft.getValue()?.goal === draftSnapshot) draft.setValue(null);
      return draft.flush();
    },
  );
  const result = item.result;
  const changed =
    result?.published && result.commit
      ? result.files
          .filter((file) => !['saved', 'deleted', 'D'].includes(file.status))
          .map((file) => file.path)
      : [];
  const readers = members.filter(
    (agent) => agent.enabled && agent.access === 'read',
  );
  const reviewer = readers.find((agent) => agent.id === target);
  const closed = ['completed', 'cancelled'].includes(item.status);
  const reviewable = changed.length > 0 && readers.length > 0;

  function review() {
    if (
      !reviewer ||
      !result ||
      !paths.length ||
      paths.some((path) => !changed.includes(path))
    )
      return;
    void operation.create(item.roomId, {
      goal: `Second opinion on ${paths.length === 1 ? paths[0] : paths.length + ' files'}\n\nRead only the selected /references files pinned at ${result.commit}. Skip workspace exploration. Assess the goal below as context only. Finish promptly with a written report under 150 words in camp_finish. Include at most two high-impact findings with evidence and suggested fixes, or state that none were found.\n\n${JSON.stringify(item.goal.slice(0, 1200))}`,
      relatedWorkId: item.id,
      start: true,
      readOnly: true,
      maxTurns: 1,
      completionMode: 'automatic',
      budget: {
        maxTasks: 1,
        maxModelRequests: 8,
        maxActions: 1,
        maxEvaluations: 1,
        maxFollowUps: 0,
      },
      participantAgentIds: [reviewer.id],
      firstAgentId: reviewer.id,
      references: paths.map((path) => ({
        kind: 'file',
        resourceId: result.resourceId,
        commit: result.commit,
        path,
      })),
    });
  }

  return (
    <>
      {operation.feedback}
      <DraftRecovery draft={draft} preview={(value) => value?.goal ?? ''} />
      {!mode && (reviewable || closed) && (
        <div className="app-actions">
          {reviewable && (
            <Button
              variant="text"
              disabled={operation.blocked}
              onClick={() => {
                setPaths(changed.slice(0, 8));
                setTarget(readers.length === 1 ? readers[0].id : '');
                setMode('review');
              }}
            >
              Second opinion…
            </Button>
          )}
          {closed && (
            <Button
              variant="text"
              disabled={operation.blocked}
              onClick={() => setMode('goal')}
            >
              New related work…
            </Button>
          )}
        </div>
      )}
      {mode && (
        <section className="work-item-form" aria-label="Related work">
          {mode === 'review' && result ? (
            <>
              <label htmlFor={id}>Read-only reviewer</label>
              <Select
                id={id}
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              >
                <option value="">Choose an Agent</option>
                {readers.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
              <p>
                Choose up to eight changed files at{' '}
                <code>{result.commit.slice(0, 8)}</code>. The reviewer can also
                read current Room files.
              </p>
              {changed.map((path) => (
                <Checkbox
                  key={path}
                  checked={paths.includes(path)}
                  disabled={
                    operation.blocked ||
                    (!paths.includes(path) && paths.length >= 8)
                  }
                  onChange={() =>
                    setPaths(
                      paths.includes(path)
                        ? paths.filter((entry) => entry !== path)
                        : [...paths, path],
                    )
                  }
                >
                  {path}
                </Checkbox>
              ))}
              <p>
                Starts separate work for one turn and up to eight model
                requests. No file changes, approval or delivery.
              </p>
            </>
          ) : (
            <>
              <label htmlFor={id}>New goal</label>
              <textarea
                id={id}
                rows={3}
                className="p9-field work-answer-field"
                value={goal}
                disabled={operation.blocked || !draft.loaded}
                onChange={(event) =>
                  draft.setValue({ goal: event.target.value })
                }
              />
              <p>
                Links back to this work. Files and permissions stay with the
                original. No Agent starts.
              </p>
            </>
          )}
          <div className="app-actions">
            {mode === 'review' ? (
              <Button
                primary
                disabled={operation.blocked || !reviewer || !paths.length}
                onClick={review}
              >
                Start read-only review
              </Button>
            ) : (
              <Button
                primary
                disabled={
                  operation.blocked ||
                  !draft.loaded ||
                  !!draft.error ||
                  !goal.trim()
                }
                onClick={() =>
                  void operation.create(
                    item.roomId,
                    {
                      relatedWorkId: item.id,
                      goal: goal.trim(),
                    },
                    goal,
                  )
                }
              >
                Save related work
              </Button>
            )}
            <Button disabled={operation.blocked} onClick={() => setMode('')}>
              Cancel
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
