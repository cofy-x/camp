import { useEffect, useId, useRef, useState } from 'react';
import { registerDraftWriter } from '../../team/draftRegistry';
import { Button } from '@cofy-x/camp-platinum';
import { automationApi, type AutomationPolicy } from './api';
import { useAutomationOperation } from './useAutomationOperation';

export function CommentCredential({
  policy,
  onSaved,
  onEditingBlocked,
}: {
  policy: AutomationPolicy;
  onSaved: (policy: AutomationPolicy) => void;
  onEditingBlocked?: () => void;
}) {
  const guardKey = useId();
  const details = useRef<HTMLDetailsElement>(null);
  const [leaveError, setLeaveError] = useState('');
  const [token, setToken] = useState('');
  const [actorText, setActorText] = useState<string | null>(null);
  const actorId =
    actorText ?? (policy.commentActorId ? String(policy.commentActorId) : '');
  const [editingRevision, setEditingRevision] = useState<number | null>(null);
  const revision = editingRevision ?? policy.revision;
  const conflict = revision !== policy.revision;
  const operation = useAutomationOperation(
    `credential:${policy.sourceId}`,
    (receipt) => {
      if (receipt.policy) onSaved(receipt.policy);
      setToken('');
      setActorText(null);
      setEditingRevision(null);
    },
  );
  const hasEdits = Boolean(token) || actorText !== null;
  useEffect(() => {
    if (!hasEdits || operation.blocked) return;
    return registerDraftWriter(
      `automation-credential:${guardKey}`,
      async () => {
        setLeaveError('Save or clear these credential edits before leaving.');
        if (details.current) details.current.open = true;
        onEditingBlocked?.();
        return false;
      },
    );
  }, [guardKey, hasEdits, operation.blocked, onEditingBlocked]);
  useEffect(() => {
    if (!hasEdits || operation.blocked) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [hasEdits, operation.blocked]);
  return (
    <details className="automation-credential" ref={details}>
      <summary>
        Comment credential ·{' '}
        {policy.credentialConfigured ? 'Configured' : 'Not configured'}
      </summary>
      <form
        className="automation-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (conflict) return;
          void operation.run((requestId) =>
            automationApi.credential(policy.sourceId, {
              requestId,
              revision,
              token,
              actorId: Number(actorId),
            }),
          );
        }}
      >
        <label>
          GitHub account ID
          <input
            className="p9-field"
            required
            type="number"
            min={1}
            value={actorId}
            disabled={operation.blocked}
            onChange={(event) => {
              operation.clearFeedback();
              setEditingRevision((current) => current ?? policy.revision);
              setActorText(event.target.value);
            }}
          />
        </label>
        <label>
          GitHub comment token
          <input
            className="p9-field"
            required
            type="password"
            minLength={20}
            maxLength={1024}
            autoComplete="new-password"
            value={token}
            disabled={operation.blocked}
            onChange={(event) => {
              operation.clearFeedback();
              setEditingRevision((current) => current ?? policy.revision);
              setToken(event.target.value);
            }}
          />
        </label>
        <p>
          Use a repository-restricted comment token. It stays on the Server.
        </p>
        <Button
          type="submit"
          disabled={operation.blocked || conflict || !token || !actorId}
        >
          Save Comment Credential
        </Button>
        {hasEdits && !operation.blocked && (
          <Button
            onClick={() => {
              operation.clearFeedback();
              setToken('');
              setActorText(null);
              setEditingRevision(null);
              setLeaveError('');
            }}
          >
            Clear Credential Edits
          </Button>
        )}
        {leaveError && hasEdits && (
          <p className="app-error" role="alert">
            {leaveError}
          </p>
        )}
        {operation.feedback}
        {conflict && !operation.blocked && (
          <div className="app-error" role="alert">
            <p>
              The policy changed while you edited this credential. Review the
              saved policy before continuing.
            </p>
            <Button
              onClick={() => {
                operation.clearFeedback();
                setEditingRevision(policy.revision);
              }}
            >
              Use Current Policy
            </Button>
          </div>
        )}
      </form>
    </details>
  );
}
