import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { PixelIcon } from '@cofy-x/camp-platinum';
import { runStatusLabel } from '../../shared/api/runStatus';
import { useTeam } from '../../team/TeamContext';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import type { Agent, RunTimeline, WorkspaceStatus } from './api';

export const ContactList = createContext<{
  host: HTMLDivElement;
  states: WorkspaceStatus['agentStates'];
  active: RunTimeline[];
} | null>(null);

// The list lives beside Rooms, but only the current composer may change
// recipients. A hidden Room or a draft still restoring cannot accept a click.
export function RoomContacts({
  members,
  selected,
  ready,
  onChoose,
}: {
  members: Agent[];
  selected: string[];
  ready: boolean;
  onChoose: (id: string) => void;
}) {
  const list = useContext(ContactList);
  const team = useTeam();
  if (!list) return null;
  return createPortal(
    members.map((agent) => {
      const state =
        list.states?.[agent.id] ??
        list.active.find((run) => run.agentId === agent.id)?.status;
      const permission =
        agent.access === 'write' ? 'Can edit files' : 'Read only';
      const status = !agent.enabled
        ? 'Disabled'
        : state
          ? runStatusLabel(state)
          : '@' + agent.handle;
      return (
        <div className="workspace-contact" key={agent.id}>
          <button
            type="button"
            className="workspace-ask"
            aria-label={'Ask ' + agent.name}
            aria-description={status + ' · ' + permission}
            aria-pressed={selected.includes(agent.id)}
            disabled={!ready || !agent.enabled}
            title={agent.name + ' · @' + agent.handle + ' · ' + permission}
            onClick={() => onChoose(agent.id)}
          >
            <IdentityAvatar avatar={agent.avatar} kind="agent" size={24} />
            <span>
              <strong>{agent.name}</strong>
              <small>{status}</small>
            </span>
          </button>
          <button
            type="button"
            className="workspace-agent-info"
            aria-label={agent.name + ' details'}
            title={agent.name + ' details'}
            onClick={() =>
              void team.navigate({ app: 'agents', agentId: agent.id })
            }
          >
            <PixelIcon name="info" size={16} />
          </button>
        </div>
      );
    }),
    list.host,
  );
}
