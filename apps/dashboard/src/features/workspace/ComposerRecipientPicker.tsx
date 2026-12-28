import type { RefObject } from 'react';
import { Button, Checkbox, PixelIcon } from '@cofy-x/camp-platinum';
import type { Agent } from './api';

export function ComposerRoutingBar({
  recipientTrigger,
  recipientPickerId,
  picking,
  hasAgentWork,
  recipientLabel,
  needsRecipient,
  postOnly,
  available,
  isAdmin,
  threadId,
  onTogglePicking,
  onClosePicking,
  onAddress,
  onSetup,
}: {
  recipientTrigger: RefObject<HTMLButtonElement | null>;
  recipientPickerId: string;
  picking: boolean;
  hasAgentWork: boolean;
  recipientLabel: string;
  needsRecipient: boolean;
  postOnly: boolean;
  available: boolean | undefined;
  isAdmin: boolean;
  threadId: string;
  onTogglePicking: () => void;
  onClosePicking: () => void;
  onAddress: (value: string[] | null) => void;
  onSetup: () => void;
}) {
  return (
    <div className="workspace-composer-routing">
      <Button
        type="button"
        ref={recipientTrigger}
        onClick={onTogglePicking}
        onKeyDown={(event) => {
          if (picking && event.key === 'Escape') {
            event.stopPropagation();
            onClosePicking();
          }
        }}
        aria-controls={picking ? recipientPickerId : undefined}
        title={'To: ' + recipientLabel}
        aria-expanded={picking}
      >
        <PixelIcon name={hasAgentWork ? 'agent' : 'conversation'} size={16} />
        <span>To: {recipientLabel} ▾</span>
      </Button>
      {hasAgentWork && !picking && !needsRecipient && (
        <Button type="button" variant="text" onClick={() => onAddress([])}>
          Post only
        </Button>
      )}
      {needsRecipient || postOnly ? (
        <span className="workspace-description" role="status">
          {needsRecipient
            ? 'Choose a recipient to continue'
            : 'Agent mentions will not start work'}
        </span>
      ) : available === false ? (
        <div className="workspace-unavailable" role="status">
          <span>
            {hasAgentWork && isAdmin
              ? 'Agent setup required'
              : 'Agent work unavailable'}
          </span>
          {isAdmin ? (
            <Button type="button" onClick={onSetup}>
              Set up…
            </Button>
          ) : hasAgentWork ? (
            <span>Ask an administrator to set it up.</span>
          ) : null}
        </div>
      ) : hasAgentWork ? (
        <span className="workspace-description">
          Visible in this {threadId ? 'thread' : 'room'}
        </span>
      ) : null}
    </div>
  );
}

export function ComposerRecipientPicker({
  id,
  disabled,
  handoff,
  discussionLabel,
  mentioned,
  postOnly,
  members,
  recipients,
  onClose,
  onAddress,
  onChoose,
  onDone,
}: {
  id: string;
  disabled: boolean;
  handoff: string;
  discussionLabel: string;
  mentioned: string[];
  postOnly: boolean;
  members: Agent[];
  recipients: string[] | null;
  onClose: () => void;
  onAddress: (value: string[] | null) => void;
  onChoose: (value: string[] | null) => void;
  onDone: () => void;
}) {
  return (
    <fieldset
      className="workspace-recipient-picker"
      id={id}
      disabled={disabled}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <legend>Send to</legend>
      <div className="app-actions">
        <Button
          type="button"
          disabled={Boolean(handoff)}
          onClick={() => onAddress(null)}
        >
          {discussionLabel}
        </Button>
        <Button type="button" onClick={() => onAddress([])}>
          Post only
        </Button>
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </div>
      {mentioned.length > 0 && !postOnly && (
        <span className="workspace-description">
          Agents mentioned in your message are included automatically.
        </span>
      )}
      {members
        .filter((member) => member.enabled)
        .map((member) => (
          <Checkbox
            key={member.id}
            label={member.name}
            checked={recipients?.includes(member.id) ?? false}
            onChange={(event) =>
              onChoose(
                event.target.checked
                  ? [...(recipients ?? []), member.id]
                  : (recipients ?? []).filter((id) => id !== member.id),
              )
            }
          />
        ))}
    </fieldset>
  );
}
