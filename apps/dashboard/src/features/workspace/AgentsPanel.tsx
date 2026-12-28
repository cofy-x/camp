import { useState } from 'react';
import { Button, type DesktopAPI } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import { AgentEditor } from './AgentEditor';
import type { Agent, Room } from './api';
import { workspaceApi } from './api';
import './agents.css';

export function AgentsPanel({
  desktop,
  room,
  agents,
  agentsDenied,
  members,
  onChange,
  onClose,
}: {
  desktop: DesktopAPI;
  room: Room;
  agents: Agent[];
  agentsDenied: boolean;
  members: Agent[];
  onChange: () => void;
  onClose: () => void;
}) {
  const { user } = useAccount();
  const admin = user.role === 'admin';
  const team = useTeam();
  const [editing, setEditing] = useState<Agent | 'new' | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const joinedIds = new Set(members.map((member) => member.id));
  const groups = [
    {
      label: 'In this room',
      joined: true,
      agents: agents.filter((agent) => joinedIds.has(agent.id)),
    },
    {
      label: 'Available agents',
      joined: false,
      agents: agents.filter((agent) => !joinedIds.has(agent.id)),
    },
  ];

  async function membership(agent: Agent, joined: boolean) {
    if (joined) {
      const answer = await desktop.dialog({
        title: 'Leave Room',
        message: `Remove ${agent.name} from ${room.name}? Queued and active requests in this Room will stop. History stays available.`,
        buttons: [
          { label: 'Cancel', value: 'cancel', cancel: true, default: true },
          { label: 'Leave Room', value: 'leave' },
        ],
      });
      if (answer?.button !== 'leave') return;
    }
    setPending(agent.id);
    setError('');
    setNotice('');
    try {
      await workspaceApi.membership(room.id, agent.id, !joined);
      onChange();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not update room membership.',
      );
    } finally {
      setPending('');
    }
  }

  return (
    <section
      className="workspace-panel workspace-agents"
      aria-label="Room agents"
    >
      <div className="workspace-panel-heading">
        <div className="app-actions">
          {!editing && (
            <Button
              disabled={Boolean(pending) || agentsDenied}
              onClick={() => {
                setNotice('');
                setError('');
                setEditing('new');
              }}
            >
              New Agent…
            </Button>
          )}
          <Button disabled={Boolean(pending)} onClick={onClose}>
            Back to Discussion
          </Button>
        </div>
      </div>
      {editing ? (
        <AgentEditor
          key={typeof editing === 'string' ? editing : editing.id}
          agent={editing === 'new' ? undefined : editing}
          room={room}
          agents={agents}
          catalogDenied={agentsDenied}
          onSave={(saved) => {
            onChange();
            setNotice(
              editing === 'new'
                ? `${saved.name} joined ${room.name}.`
                : `${saved.name} was updated.`,
            );
          }}
          onClose={() => setEditing(null)}
          onPending={(value) => setPending(value ? 'editor' : '')}
        />
      ) : (
        <>
          {error && (
            <p className="app-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="workspace-agent-notice" role="status">
              {notice}
            </p>
          )}
          {groups.map((group) =>
            !group.joined && group.agents.length === 0 ? null : (
              <section
                key={group.label}
                className="workspace-agent-group"
                aria-label={group.label}
              >
                <h3>
                  {group.label} <span>{group.agents.length}</span>
                </h3>
                {group.agents.length === 0 && (
                  <p className="workspace-description">
                    {admin
                      ? 'Add an available Agent or create one.'
                      : 'Add an available Agent to this Room.'}
                  </p>
                )}
                <ul className="workspace-agent-list">
                  {group.agents.map((agent) => (
                    <li key={agent.id}>
                      <IdentityAvatar avatar={agent.avatar} kind="agent" />
                      <div className="workspace-agent-copy">
                        <strong>{agent.name}</strong>
                        <small>
                          @{agent.handle} ·{' '}
                          {agent.ownerUserId
                            ? `${team.members.find((member) => member.id === agent.ownerUserId)?.name ?? 'Team member'} · `
                            : 'Team owned · '}
                          {agent.enabled
                            ? agent.access === 'write'
                              ? 'Can edit files'
                              : 'Read only'
                            : 'Disabled'}
                        </small>
                        {agent.instructions ? (
                          <details className="workspace-agent-responsibilities">
                            <summary>Responsibilities</summary>
                            <p>{agent.instructions}</p>
                          </details>
                        ) : (
                          <p>A general-purpose assistant.</p>
                        )}
                      </div>
                      <div className="workspace-agent-actions">
                        {(admin ||
                          agent.ownerUserId === user.id ||
                          (!agent.ownerUserId && !group.joined)) && (
                          <Button
                            disabled={
                              Boolean(pending) ||
                              (!group.joined && !agent.enabled)
                            }
                            onClick={() => void membership(agent, group.joined)}
                          >
                            {pending === agent.id
                              ? 'Updating…'
                              : group.joined
                                ? 'Leave Room'
                                : 'Join Room'}
                          </Button>
                        )}
                        {(admin || agent.ownerUserId === user.id) && (
                          <Button
                            disabled={Boolean(pending)}
                            onClick={() => {
                              setNotice('');
                              setError('');
                              setEditing(agent);
                            }}
                          >
                            Edit
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ),
          )}
        </>
      )}
    </section>
  );
}
