import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, Checkbox, PixelIcon, Select } from '@cofy-x/camp-platinum';
import { useMountedRef } from '../../shared/hooks/useMountedRef';
import { registerDraftWriter } from '../../team/draftRegistry';
import { AvatarPicker } from '../identity/AvatarPicker';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import { useRunners } from '../runners/useRunners';
import { agentIcon } from './agentIcon';
import type { AgentPreset } from './agentPresets';
import { agentPresets, suggestAgentHandle } from './agentPresets';
import type { Agent, Room } from './api';
import { workspaceApi } from './api';

export function agentEditorBlock(saving: boolean, dirty: boolean) {
  if (saving) return 'Wait for the Agent update to finish.';
  if (dirty) return 'Save or cancel your Agent edits before leaving.';
  return '';
}

export function AgentEditor({
  agent,
  room,
  agents,
  catalogDenied,
  showHeading = true,
  navigationError,
  onSave,
  onClose,
  onPending,
  onDirtyChange,
}: {
  agent?: Agent;
  room?: Room;
  agents: Agent[];
  catalogDenied: boolean;
  showHeading?: boolean;
  navigationError?: string;
  onSave: (agent: Agent) => void;
  onClose: () => void;
  onPending: (pending: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const handleHelp = useId();
  const scopeId = useId();
  const runners = useRunners();
  const [preferredRunnerId, setPreferredRunnerId] = useState(
    agent?.preferredRunnerId ?? '',
  );
  const [name, setName] = useState(agent?.name ?? '');
  const [customHandle, setCustomHandle] = useState(agent?.handle ?? null);
  const [submittedHandle, setSubmittedHandle] = useState<string | null>(null);
  const [icon, setIcon] = useState<string>(agentIcon(agent?.icon ?? 'agent'));
  const [avatar, setAvatar] = useState(agent?.avatar ?? '');
  const [choosingAvatar, setChoosingAvatar] = useState(false);
  const [instructions, setInstructions] = useState(agent?.instructions ?? '');
  const [access, setAccess] = useState<Agent['access']>(
    agent?.access ?? 'write',
  );
  const [preset, setPreset] = useState<AgentPreset['id']>('custom');
  const [enabled, setEnabled] = useState(agent?.enabled ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState('');
  const saving = useRef(false);
  const unsaved = useRef(false);
  const mounted = useMountedRef();
  const roomId = room?.id;
  const handle =
    customHandle ??
    submittedHandle ??
    suggestAgentHandle(
      name,
      agents.filter((item) => item.id !== agent?.id).map((item) => item.handle),
    );
  const dirty =
    name.trim() !== (agent?.name ?? '') ||
    handle.trim() !== (agent?.handle ?? '') ||
    icon !== agentIcon(agent?.icon ?? 'agent') ||
    avatar !== (agent?.avatar ?? '') ||
    instructions !== (agent?.instructions ?? '') ||
    access !== (agent?.access ?? 'write') ||
    enabled !== (agent?.enabled ?? true) ||
    preferredRunnerId !== (agent?.preferredRunnerId ?? '');
  const canSave = (!agent || dirty) && Boolean(name.trim() && handle.trim());
  const saveScope = agent
    ? dirty && 'Changes apply in every Room this Agent joins.'
    : room &&
      'Adding your Agent shares it with everyone in this Room. They can ask it to work using its selected Runner.';

  useLayoutEffect(() => {
    unsaved.current = dirty;
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!roomId) return;
    return registerDraftWriter(`room-agent-editor:${handleHelp}`, async () => {
      const warning = agentEditorBlock(saving.current, unsaved.current);
      if (warning) setBlocked(warning);
      return !warning;
    });
  }, [roomId, handleHelp]);

  function choosePreset(value: AgentPreset) {
    setPreset(value.id);
    setName(value.name);
    setSubmittedHandle(null);
    setIcon(value.icon);
    setInstructions(value.instructions);
    setAccess(value.access);
  }

  async function save() {
    if (!canSave || saving.current) return;
    saving.current = true;
    setSubmittedHandle(handle);
    setPending(true);
    onPending(true);
    setError('');
    setBlocked('');
    try {
      const value = {
        ...agent,
        name: name.trim(),
        handle: handle.trim(),
        icon,
        avatar,
        instructions,
        access,
        enabled,
        preferredRunnerId,
      };
      const saved =
        agent || !room
          ? await workspaceApi.saveAgent(value)
          : await workspaceApi.createRoomAgent(room.id, value);
      if (mounted.current) {
        onSave(saved.agent);
        onClose();
      }
    } catch (error) {
      if (mounted.current)
        setError(
          error instanceof Error ? error.message : 'Could not save this agent.',
        );
    } finally {
      saving.current = false;
      if (mounted.current) {
        setPending(false);
        onPending(false);
      }
    }
  }

  if (catalogDenied) return null;
  return (
    <form
      className="workspace-editor workspace-agent-editor"
      aria-label="Agent settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="workspace-agent-editor-fields">
        {showHeading && (
          <h3>
            {agent
              ? `Edit ${agent.name}`
              : room
                ? `Add an agent to ${room.name}`
                : 'Create your Agent'}
          </h3>
        )}
        <div className="workspace-agent-identity">
          <label>
            Name
            <input
              className="p9-field"
              autoFocus
              required
              disabled={pending}
              maxLength={120}
              placeholder="For example, Product Writer"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSubmittedHandle(null);
              }}
            />
          </label>
          <div>
            <label>
              Handle
              <input
                className="p9-field"
                required
                disabled={pending}
                aria-describedby={handleHelp}
                pattern="[a-z]([a-z0-9_]|-){0,47}"
                maxLength={48}
                value={handle}
                onChange={(event) =>
                  setCustomHandle(event.target.value.toLowerCase())
                }
              />
            </label>
            <p id={handleHelp} className="workspace-description">
              Start with a letter. Use lowercase letters, numbers, hyphens or
              underscores.
            </p>
          </div>
        </div>
        <label>
          Responsibilities
          <textarea
            className="p9-field"
            disabled={pending}
            rows={4}
            maxLength={8192}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="What should this agent focus on?"
          />
        </label>
        {!agent && (
          <details>
            <summary>Start with a role</summary>
            <fieldset
              className="workspace-agent-presets"
              disabled={pending}
              aria-label="Agent roles"
            >
              <div>
                {agentPresets.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    aria-label={item.label}
                    aria-pressed={preset === item.id}
                    onClick={() => choosePreset(item)}
                  >
                    <PixelIcon name={agentIcon(item.icon)} size={24} />
                    <span>
                      <strong>{item.label}</strong>
                      <small>{item.description}</small>
                    </span>
                  </Button>
                ))}
              </div>
            </fieldset>
          </details>
        )}
        <div className="workspace-agent-routing">
          <div className="workspace-agent-access">
            <Select
              disabled={pending}
              label="File access"
              value={access}
              onChange={(event) =>
                setAccess(event.target.value as Agent['access'])
              }
            >
              <option value="write">Can edit files</option>
              <option value="read">Read only</option>
            </Select>
            {access === 'write' && (
              <p className="workspace-description">
                Checked results from ordinary requests are saved to Room files.
              </p>
            )}
          </div>
          <div>
            <Select
              label="Preferred Runner"
              value={preferredRunnerId}
              disabled={pending || runners.loading}
              onChange={(event) => setPreferredRunnerId(event.target.value)}
            >
              <option value="">
                {agent ? 'No preferred Runner' : 'Use your default Runner'}
              </option>
              {runners.runners
                .filter((runner) => !runner.revoked)
                .map((runner) => (
                  <option
                    key={runner.id}
                    value={runner.id}
                    disabled={!runner.enabled}
                  >
                    {runner.name}
                    {!runner.online ? ' · Offline, work will queue' : ''}
                  </option>
                ))}
            </Select>
            {runners.error && (
              <p className="app-error" role="alert">
                {runners.error}
              </p>
            )}
          </div>
        </div>
        <details
          className="camp-avatar-disclosure"
          onToggle={(event) => setChoosingAvatar(event.currentTarget.open)}
        >
          <summary>
            <span>
              <IdentityAvatar avatar={avatar} kind="agent" size={32} />
              Avatar
            </span>
          </summary>
          {choosingAvatar && (
            <AvatarPicker
              kind="agent"
              value={avatar}
              onChange={setAvatar}
              disabled={pending}
              automatic={!agent}
            />
          )}
        </details>
        {agent && (
          <Checkbox
            disabled={pending}
            label="Enabled"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
        )}
        {agent?.enabled && !enabled && (
          <p className="workspace-description">
            Disabling this Agent cancels its queued and active work in every
            Room.
          </p>
        )}
      </div>
      <footer className="workspace-agent-editor-actions">
        {(error || navigationError || blocked) && (
          <p className="app-error" role="alert">
            {error || navigationError || blocked}
          </p>
        )}
        <div className="workspace-agent-editor-save-row">
          {saveScope && (
            <p id={scopeId} className="workspace-description">
              {saveScope}
            </p>
          )}
          <div className="app-actions">
            <Button type="button" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button
              primary
              type="submit"
              disabled={pending || !canSave}
              aria-describedby={saveScope ? scopeId : undefined}
            >
              {pending
                ? 'Saving…'
                : agent
                  ? 'Save Agent'
                  : room
                    ? 'Create and Add'
                    : 'Create Agent'}
            </Button>
          </div>
        </div>
      </footer>
    </form>
  );
}
