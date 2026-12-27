import { useEffect, useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { runnersApi, type Runner, type Enrollment } from './api';
import type { useRunnerEnrollments } from './useRunners';
import { RoomSetup } from '../settings/RoomSetup';
import { runnerSetupCommand } from './presentation';

export function ConnectRunner({
  codesRead,
  runners,
  onConnected,
}: {
  runners: Runner[];
  codesRead: ReturnType<typeof useRunnerEnrollments>;
  onConnected: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [roomId, setRoomId] = useState('');
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const enrollments = codesRead.data?.enrollments ?? [];
  const codesError = codesRead.error;
  const refreshCodes = () => void codesRead.refresh();
  const observed = enrollments.find(
    (item) => item.id === enrollment?.enrollment.id,
  );
  // Consumption and revocation permanently invalidate the issued credential,
  // even after that history record leaves the bounded list.
  useEffect(() => {
    if (
      enrollment?.token &&
      observed &&
      (observed.revoked || observed.runnerId)
    )
      setEnrollment({ enrollment: observed, token: '' });
  }, [enrollment, observed]);
  const latest = observed ?? enrollment?.enrollment;
  const consumed = latest?.runnerId;
  const connected = runners.find((runner) => runner.id === consumed);
  const ready =
    connected?.online &&
    connected.enabled &&
    !connected.revoked &&
    connected.capabilities.ready &&
    (connected.modelConfigured || connected.runtime === 'fixture');
  const expired = latest && new Date(latest.expiresAt).getTime() <= Date.now();
  const visibleCode =
    enrollment?.token && !latest?.revoked && !consumed && !expired;
  const unused = enrollments.filter(
    (item) =>
      !item.revoked &&
      !item.runnerId &&
      new Date(item.expiresAt).getTime() > Date.now() &&
      item.id !== enrollment?.enrollment.id,
  );

  async function revoke(id: string) {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await runnersApi.revokeEnrollment(id);
      setEnrollment((current) =>
        current?.enrollment.id === id ? null : current,
      );
      setNotice('Connection code revoked.');
      refreshCodes();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not revoke this connection code.',
      );
    } finally {
      setPending(false);
    }
  }

  async function enroll() {
    if (!name.trim() || pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      setEnrollment(await runnersApi.enroll(name.trim()));
      setName('');
      setRoomId('');
      refreshCodes();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not create a connection code.',
      );
      refreshCodes();
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="camp-runner-connect" aria-label="Connect Runner">
      <section
        className="camp-runner-connect-step"
        aria-label="Prepare the Runner"
      >
        <h3>1. Build on the Runner machine</h3>
        <p>
          Check out the same Camp revision as the Server. From the root of that
          checkout, build the Runner and its runtime.
        </p>
        <pre>
          <code>
            make install &amp;&amp; make build &amp;&amp; make runtime
          </code>
        </pre>
        <p className="camp-runner-hint">
          Run as a regular user on macOS 15+ with Apple Silicon. On Ubuntu 24.04
          amd64, run the Runner as root with Docker Engine, FUSE and Bubblewrap
          available.
        </p>
      </section>
      <section
        className="camp-runner-connect-step"
        aria-label="Pair the Runner"
      >
        <h3>2. Pair the Runner</h3>
        {codesRead.accessDenied ? null : consumed ? (
          <>
            <p role="status">
              {latest.name} registered.{' '}
              {ready ? (
                connected.runtime === 'fixture' ? (
                  'Test executor ready.'
                ) : (
                  'Online and ready to use.'
                )
              ) : connected?.online ? (
                'Open the Runner to check model and machine readiness.'
              ) : (
                <>
                  Start <code>./dist/camp runner run</code> with the same
                  account and data directory as setup. If you used a custom
                  directory, use the run command printed by setup.
                </>
              )}
            </p>
            {ready && (
              <RoomSetup
                key={consumed}
                roomId={roomId}
                onRoom={setRoomId}
                preferredRunnerId={consumed}
              />
            )}
            <div className="app-actions">
              <Button
                primary={!ready}
                onClick={() => {
                  setEnrollment(null);
                  setNotice('');
                  setError('');
                  onConnected(consumed);
                }}
              >
                Open Runner
              </Button>
              <Button onClick={() => setEnrollment(null)}>
                Connect Another…
              </Button>
            </div>
          </>
        ) : visibleCode ? (
          <section
            className="camp-runner-code"
            aria-label="One-time connection code"
          >
            <p>Run setup in the same checkout.</p>
            <pre>
              <code>
                {runnerSetupCommand(
                  globalThis.location?.origin,
                  enrollment.enrollment.name,
                )}
              </code>
            </pre>
            <p>
              Paste this code when setup asks. Keep it private and save it
              before hiding.
            </p>
            <label>
              Connection code
              <textarea
                className="p9-field camp-runner-token"
                aria-label="Connection code"
                value={enrollment.token}
                readOnly
                rows={2}
                spellCheck={false}
              />
            </label>
            <div className="app-actions">
              <Button
                onClick={() =>
                  void navigator.clipboard
                    .writeText(enrollment.token)
                    .then(() => setNotice('Connection code copied.'))
                    .catch(() =>
                      setError(
                        'Could not copy. Select the code and copy it manually.',
                      ),
                    )
                }
              >
                Copy Code
              </Button>
              <Button disabled={pending} onClick={() => setEnrollment(null)}>
                Hide Code
              </Button>
              <Button
                disabled={pending}
                onClick={() => void revoke(enrollment.enrollment.id)}
              >
                Revoke Code
              </Button>
            </div>
            <p className="camp-runner-hint">
              Expires{' '}
              {new Date(enrollment.enrollment.expiresAt).toLocaleString()}.
            </p>
            <p>
              Start the Runner with setup’s run command. Background service
              setup is optional.
            </p>
            <p role="status">
              Waiting for registration…{' '}
              <Button onClick={refreshCodes}>Check Connection</Button>
            </p>
          </section>
        ) : (
          <>
            {(latest?.revoked || expired) && (
              <p className="app-error">
                This connection code {expired ? 'expired' : 'was revoked'}.
                Create a new code to connect.
              </p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void enroll();
              }}
            >
              <p>
                Choose a name you’ll recognize. Setup will ask for the one-time
                code on the Runner machine.
              </p>
              <label>
                Runner name
                <input
                  className="p9-field"
                  aria-label="Runner name"
                  value={name}
                  maxLength={100}
                  disabled={pending}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="For example, Studio"
                />
              </label>
              <Button primary type="submit" disabled={pending || !name.trim()}>
                {pending ? 'Creating…' : 'Create Connection Code'}
              </Button>
            </form>
          </>
        )}
        {error && (
          <p className="app-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {codesError && (
          <p className="app-error" role="alert">
            {codesError} <Button onClick={refreshCodes}>Retry Codes</Button>
          </p>
        )}
      </section>
      {unused.length > 0 && (
        <details className="camp-runner-pending-codes">
          <summary>Pending connection codes ({unused.length})</summary>
          <p className="camp-runner-hint">
            Hidden codes cannot be shown again. Revoke any you no longer need.
          </p>
          <ul>
            {unused.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    Expires {new Date(item.expiresAt).toLocaleString()}
                  </small>
                </div>
                <Button disabled={pending} onClick={() => void revoke(item.id)}>
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
