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
import { reusableAgents, roomSetupOptions } from './roomSetupOptions';

export function RoomSetup({
  roomId,
  onRoom,
  preferredRunnerId,
}: {
  roomId: string;
  onRoom?: (id: string) => void;
  preferredRunnerId?: string;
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
      {onRoom && <h3>Choose where to work</h3>}
      {rooms.error ? (
        <p className="app-error" role="alert">
          {rooms.error}
        </p>
      ) : !rooms.data ? (
        <p role="status">Loading Rooms…</p>
      ) : !onRoom && !room ? (
        <p role="status">Waiting for the imported Room…</p>
      ) : !list.length ? (
        <Button
          onClick={() => void team.navigate({ app: 'workspace', roomId: '' })}
        >
          Create a Room in Discussion…
        </Button>
      ) : (
        <>
          {onRoom && (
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
          )}
          {room && (
            <RoomAgent
              key={room.id}
              room={room}
              preferredRunnerId={preferredRunnerId}
            />
          )}
        </>
      )}
    </div>
  );
}

function RoomAgent({
  room,
  preferredRunnerId,
}: {
  room: Room;
  preferredRunnerId?: string;
}) {
  const { user } = useAccount();
  const team = useTeam();
  const [selected, select] = useState('');
  const agents = useRead<{ agents: Agent[] }>('/agents');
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
          preferredRunnerId,
        )
      : null;
  const reusable =
    options?.preferred && agents.data && members.data
      ? reusableAgents(
          agents.data.agents,
          members.data.members,
          options.available,
          user.id,
          options.preferred,
        )
      : [];
  const suggested = options?.suggested;
  // Prefer the owner's working Agent across projects. A suggestion alone
  // neither grants membership nor starts a turn.
  const suggestedId =
    suggested?.online && suggested.agent.ownerUserId === user.id
      ? suggested.agent.id
      : reusable[0]?.agent.id ||
        (suggested?.online || !options?.preferred
          ? suggested?.agent.id
          : 'create');
  const id = selected || suggestedId;
  const choice = options?.choices.find(({ agent }) => agent.id === id);
  const joining = reusable.find(({ agent }) => agent.id === id);
  const check = useWorkExecution(
    room.id,
    choice ? [choice.agent.id] : [],
    'human',
    Boolean(choice),
  );
  const error =
    members.error ||
    runners.error ||
    defaults.error ||
    agents.error ||
    check.error;
  if (error)
    return (
      <p className="app-error" role="alert">
        {error}
      </p>
    );
  if (!options || !agents.data)
    return <p role="status">Loading Agents and Runners…</p>;
  const { choices, available, preferred } = options;
  const issue =
    check.issue?.code === 'runner_required' && choice
      ? `${choice.agent.name} has no Runner assigned.`
      : check.issue?.message;
  const unroutedDefault =
    !selected &&
    !choice?.agent.ownerUserId &&
    ['runner_required', 'runner_forbidden'].includes(check.issue?.code ?? '');
  const adding = Boolean(
    preferred && (id === 'create' || joining || unroutedDefault),
  );
  return (
    <>
      {(choices.length > 0 || reusable.length > 0) && (
        <Select
          label="Agent"
          value={adding && !joining ? 'create' : choice || joining ? id : ''}
          onChange={(event) => select(event.target.value)}
        >
          {!choice && !adding && (
            <option value="" disabled>
              Choose an available Agent
            </option>
          )}
          {choices.map(({ agent }) => (
            <option key={agent.id} value={agent.id}>
              {agent.name} (@{agent.handle})
            </option>
          ))}
          {reusable.map(({ agent }) => (
            <option key={agent.id} value={agent.id}>
              {agent.name} (@{agent.handle}) · Add here
            </option>
          ))}
          {preferred && <option value="create">Create a new Agent…</option>}
        </Select>
      )}
      {adding && preferred ? (
        <AddAgent
          key={id}
          room={room}
          joining={joining}
          agents={agents.data.agents}
          refreshing={
            agents.refreshing || members.refreshing || runners.refreshing
          }
          runners={available}
          preferred={preferred}
          onAdded={select}
        />
      ) : (!choice && selected && members.refreshing) ||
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
  joining,
  agents,
  refreshing,
  runners,
  preferred,
  onAdded,
}: {
  room: Room;
  joining?: { agent: Agent; runner: Runner };
  agents: Agent[];
  refreshing: boolean;
  runners: Runner[];
  preferred: Runner;
  onAdded: (id: string) => void;
}) {
  const { user } = useAccount();
  const team = useTeam();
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
      ...agents.map((agent) => agent.handle),
      ...team.members.map((member) => member.username),
    ]);

  async function add() {
    if (pending || refreshing) return;
    setPending(true);
    setError('');
    try {
      if (joining) {
        await workspaceApi.membership(room.id, joining.agent.id, true);
        onAdded(joining.agent.id);
        return;
      }
      if (!runner) return;
      // Retain the handle across a lost receipt so retry cannot create a duplicate.
      setSubmittedHandle(handle);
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
      {joining ? (
        <p>
          Everyone in {room.name} can ask <strong>{joining.agent.name}</strong>{' '}
          to {joining.agent.access === 'write' ? 'edit' : 'read'} Room files on{' '}
          <strong>{joining.runner.name}</strong>. Runner permissions stay
          unchanged.
        </p>
      ) : (
        <>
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
            Everyone in {room.name} can ask <strong>@{handle}</strong> to work
            on this Runner. Runner permissions stay unchanged.
          </p>
          <Checkbox
            label="Allow this Agent to edit Room files"
            disabled={pending}
            checked={write}
            onChange={(event) => setWrite(event.target.checked)}
          />
        </>
      )}
      {error && (
        <p className="app-error" role="alert">
          {error}
        </p>
      )}
      <Button
        primary
        onClick={() => void add()}
        disabled={!(joining || runner) || pending || refreshing}
      >
        {pending
          ? 'Adding…'
          : joining
            ? 'Use this Agent here'
            : 'Create and Add'}
      </Button>
    </div>
  );
}
