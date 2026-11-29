import { useRef, useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { APIError } from '../../shared/api/http';
import {
  clearSessionReceipt,
  readSessionReceipt,
  receiptKey,
  writeSessionReceipt,
} from '../../shared/sessionReceipt';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import { githubApi } from './api';

// Configuration and dismissal start no model work. Keep only their receipt ID
// in tab storage: webhook secrets must never be persisted in browser recovery.
export function useGitHubOperation(scope: string) {
  const { user } = useAccount();
  const team = useTeam();
  const key = receiptKey(user.id, 'github-operation', scope);
  const [recovery, setRecovery] = useState(() =>
    readSessionReceipt(
      key,
      (value): value is string => typeof value === 'string',
    ),
  );
  const pending = useRef(recovery);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);

  function confirmed() {
    clearSessionReceipt(key);
    pending.current = null;
    setRecovery(null);
    setError('');
    setMissing(false);
    team.refresh();
  }

  async function run(action: (requestId: string) => Promise<unknown>) {
    if (inFlight.current || pending.current) return false;
    inFlight.current = true;
    const requestId = crypto.randomUUID();
    setBusy(true);
    setError('');
    try {
      writeSessionReceipt(key, requestId);
      pending.current = requestId;
      await action(requestId);
      confirmed();
      return true;
    } catch (error) {
      if (pending.current === requestId) {
        if (
          !(error instanceof APIError) ||
          !error.status ||
          error.status >= 500
        )
          setRecovery(requestId);
        else {
          clearSessionReceipt(key);
          pending.current = null;
        }
      }
      setError(
        error instanceof Error
          ? error.message
          : 'The operation could not be confirmed.',
      );
      team.refresh();
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function check() {
    const requestId = pending.current;
    if (!requestId || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await githubApi.receipt(requestId);
      confirmed();
    } catch (error) {
      setMissing(error instanceof APIError && error.status === 404);
      setError(
        error instanceof APIError && error.status === 404
          ? 'No saved receipt yet. Check again before making another change.'
          : error instanceof Error
            ? error.message
            : 'Could not check the saved operation.',
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const feedback = (
    <>
      {(error || recovery) && (
        <p className="app-error" role="alert">
          {recovery ? `Save not confirmed.${error ? ` ${error}` : ''}` : error}
        </p>
      )}
      {recovery && (
        <div className="github-recovery">
          <Button disabled={busy} onClick={() => void check()}>
            Check Saved Operation
          </Button>
          {missing && (
            <details>
              <summary>Clear recovery</summary>
              <p>Clearing recovery does not cancel an in-flight change.</p>
              <Button disabled={busy} onClick={confirmed}>
                Refresh and Clear Recovery
              </Button>
            </details>
          )}
        </div>
      )}
    </>
  );
  return { run, feedback, blocked: busy || Boolean(recovery), busy };
}
