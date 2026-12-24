import { useState } from 'react';
import { Button, Checkbox, Select } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import type { ExecutionDefaults, Runner } from '../runners/api';
import { runnerStatus } from '../runners/presentation';
import { useWorkExecution } from '../workitems/useWorkExecution';
import { suggestAgentHandle } from '../workspace/agentPresets';
import { workspaceApi, type Agent, type Room } from '../workspace/api';
import { roomSetupOptions } from './roomSetupOptions';

export function RoomSetup({
  roomId,
  onRoom,
}: {
  roomId: string;
  onRoom: (id: string) => void;
}) {
  const team = useTeam();
  const rooms = useRead<{ rooms: Room[] }>('/rooms');
  const list = rooms.data?.rooms ?? [];
  const room = roomId
    ? list.find((item) => item.id === roomId)
    : list.length === 1
      ? list[0]
      : undefined;
  return (
    <div className="camp-room-setup">
      <h3>Choose where to work</h3>
      {rooms.error ? (
        <p className="app-error" role="alert">
          {rooms.error}
        </p>
      ) : !rooms.data ? (
        <p role="status">Loading Rooms…</p>
      ) : !list.length ? (
        <Button
          onClick={() => void team.navigate({ app: 'workspace', roomId: '' })}
        >
          Create a Room in Discussion…
        </Button>
      ) : (
        <>
          <Select
            label="Room"
            value={room?.id ?? ''}
            onChange={(event) => onRoom(event.target.value)}
          >
            {!room && (
              <option value="" disabled>
                Choose a Room
              </option>
            )}
            {list.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
          {room && <RoomAgent key={room.id} room={room} />}
        </>
      )}
    </div>
  );
}

function RoomAgent({ room }: { room: Room }) {
  const { user } = useAccount();
  const team = useTeam();
  const [selected, select] = useState('');
  const members = useRead<{ members: Agent[] }>(
    `/rooms/${encodeURIComponent(room.id)}/members`,
  );
  const runners = useRead<{ runners: Runner[] }>('/runners');
  const defaults = useRead<ExecutionDefaults>('/execution-defaults');
  const options =
    members.data && runners.data && defaults.data
      ? roomSetupOptions(
          room,
          members.data.members,
          runners.data.runners,
          defaults.data,
          user.id,
        )
      : null;
  const choice = selected
    ? options?.choices.find(({ agent }) => agent.id === selected)
    : options?.suggested;
  const check = useWorkExecution(
    room.id,
    choice ? [choice.agent.id] : [],
    'human',
    Boolean(choice),
  );
  const error = members.error || runners.error || defaults.error || check.error;
  if (error)
    return (
      <p className="app-error" role="alert">
        {error}
      </p>
    );
  if (!options) return <p role="status">Loading Agents and Runners…</p>;
  const { choices, available, preferred } = options;
  const issue =
    check.issue?.code === 'runner_required' && choice
      ? `${choice.agent.name} has no Runner assigned.`
      : check.issue?.message;
  return (
    <>
      {choices.length > 0 && (
        <Select
          label="Agent"
          value={choice?.agent.id ?? ''}
          onChange={(event) => select(event.target.value)}
        >
          {!choice && (
            <option value="" disabled>
              Choose an available Agent
            </option>
          )}
          {choices.map(({ agent }) => (
            <option key={agent.id} value={agent.id}>
              @{agent.handle}
            </option>
          ))}
        </Select>
      )}
      {(!choice && selected && members.refreshing) ||
      (choice && !check.ready && !issue) ? (
        <p role="status">Checking Runner access…</p>
      ) : choice?.online && check.ready ? (
        <>
          <p role="status">
            {choice.runner?.name} is online. {choice.agent.name} can{' '}
            {choice.agent.access === 'write' ? 'edit' : 'read'} Room files.
          </p>
          <Button
            primary
            onClick={() =>
              void team.navigate({
                app: 'work',
                roomId: room.id,
                newWork: true,
                agentId: choice.agent.id,
              })
            }
          >
            New work…
          </Button>
        </>
      ) : (
        <>
          <p role="status">
            {issue ??
              (choice?.runner
                ? `${choice.runner.name} · ${runnerStatus(choice.runner)}`
                : 'This Room needs an Agent with Runner access.')}
          </p>
          {preferred && choice?.agent.ownerUserId !== user.id && (
            <AddAgent
              key={choice?.agent.id}
              room={room}
              runners={available}
              preferred={preferred}
              onAdded={select}
            />
          )}
          <div className="app-actions">
            <Button
              variant="text"
              onClick={() =>
                void team.navigate({ app: 'agents', agentId: choice?.agent.id })
              }
            >
              Open Agents
            </Button>
            <Button
              variant="text"
              onClick={() =>
                void team.navigate({
                  app: 'runners',
                  runnerId: choice?.runner?.id,
                })
              }
            >
              Open Runners
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function AddAgent({
  room,
  runners,
  preferred,
  onAdded,
}: {
  room: Room;
  runners: Runner[];
  preferred: Runner;
  onAdded: (id: string) => void;
}) {
  const { user } = useAccount();
  const team = useTeam();
  const agents = useRead<{ agents: Agent[] }>('/agents');
  const [runnerId, setRunnerId] = useState(preferred.id);
  const [write, setWrite] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [submittedHandle, setSubmittedHandle] = useState('');
  const runner = runners.find((item) => item.id === runnerId);
  const name = `${user.name}’s Assistant`;
  const handle =
    submittedHandle ||
    suggestAgentHandle(`${user.username}-assistant`, [
      ...(agents.data?.agents ?? []).map((agent) => agent.handle),
      ...team.members.map((member) => member.username),
    ]);

  async function create() {
    if (!runner || pending || !agents.data || agents.error) return;
    // Keep the same unique handle if the Server accepts the write but
    // the reply is lost. A retry cannot silently create a second Agent.
    setSubmittedHandle(handle);
    setPending(true);
    setError('');
    try {
      const { agent } = await workspaceApi.createRoomAgent(room.id, {
        name,
        handle,
        access: write ? 'write' : 'read',
        enabled: true,
        preferredRunnerId: runner.id,
      });
      onAdded(agent.id);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not add your Agent.',
      );
    } finally {
      team.refresh();
      setPending(false);
    }
  }

  return (
    <div className="camp-setup-agent">
      <strong>Add your own Agent</strong>
      <Select
        label="Runner"
        value={runner?.id ?? ''}
        disabled={pending}
        onChange={(event) => setRunnerId(event.target.value)}
      >
        {!runner && (
          <option value="" disabled>
            Choose an available Runner
          </option>
        )}
        {runners.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      <p>
        Everyone in {room.name} can ask <strong>@{handle}</strong> to work on
        this Runner. Runner permissions stay unchanged.
      </p>
      <Checkbox
        label="Allow this Agent to edit Room files"
        disabled={pending}
        checked={write}
        onChange={(event) => setWrite(event.target.checked)}
      />
      {(error || agents.error) && (
        <p className="app-error" role="alert">
          {error || agents.error}
        </p>
      )}
      <Button
        primary
        onClick={() => void create()}
        disabled={!runner || pending || !agents.data || Boolean(agents.error)}
      >
        {pending ? 'Adding…' : 'Create and Add'}
      </Button>
    </div>
  );
}
