import { useRef, useState } from 'react';
import { Button, Select } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import type { Room } from '../workspace/api';
import { useRead } from '../../shared/reads/useRead';
import type { Runner } from './api';
import { RunnerStorage } from './RunnerStorage';
import { useFirstTask } from './useFirstTask';

export function RunnerReadiness({
  runner,
  active,
  getActivationRevision,
}: {
  runner: Runner;
  active: boolean;
  getActivationRevision: () => number;
}) {
  const team = useTeam();
  const { user } = useAccount();
  const task = useFirstTask(runner, active, getActivationRevision);
  const [open, setOpen] = useState(false);
  const verificationAction = useRef<HTMLButtonElement>(null);
  const roomsRead = useRead<{ rooms: Room[] }>('/rooms', {
    enabled: open && active,
  });
  const rooms = roomsRead.data?.rooms;
  const [choice, setChoice] = useState<string | null>(null);
  if (open && choice === null && rooms?.length) setChoice(rooms[0].id);
  const { pending, error } = task;
  const lockedRoomId = task.receipt.roomId;
  const selected = lockedRoomId || choice;
  const roomId = rooms?.find((room) => room.id === selected)?.id ?? '';
  const admitted = task.receipt.phase === 'admitted';
  const verified = Boolean(runner.firstTaskSucceededAt);
  const readiness = runner.capabilities.readiness;
  const native =
    runner.runtime === 'native' && runner.capabilities.executor !== 'fixture';
  const own = runner.ownerUserId === user.id;
  const canTest =
    own &&
    runner.enabled &&
    !runner.revoked &&
    native &&
    runner.capabilities.ready &&
    runner.modelConfigured;
  const canSubmit = admitted || (canTest && Boolean(roomId));

  if (!native) return null;
  return (
    <section
      className="camp-runner-readiness"
      aria-label={`${runner.name} readiness`}
    >
      <RunnerStorage runner={runner} />
      {!runner.revoked && runner.enabled && (
        <>
          {!runner.capabilities.ready ? (
            <div className="camp-runner-next-step">
              <h3>Execution needs attention</h3>
              <p className="app-error">
                {runner.capabilities.reason ||
                  'The Runner has not reported that it can execute work.'}
              </p>
              {readiness?.checks.some((check) => check.status !== 'passed') && (
                <ul>
                  {readiness.checks
                    .filter((check) => check.status !== 'passed')
                    .map((check) => (
                      <li key={check.id}>
                        {check.label}: {check.detail || check.status}
                      </li>
                    ))}
                </ul>
              )}
              <p>Check the Runner on its host machine, then refresh here.</p>
            </div>
          ) : !runner.modelConfigured ? (
            <div className="camp-runner-next-step">
              <h3>Connect a model</h3>
              <p>
                {user.role === 'admin'
                  ? 'Configure the Server model before running Agent work.'
                  : 'Ask an administrator to configure the Server model before running Agent work.'}
              </p>
              {user.role === 'admin' && (
                <Button
                  onClick={() =>
                    void team.navigate({ app: 'settings', section: 'models' })
                  }
                >
                  Configure Model…
                </Button>
              )}
            </div>
          ) : (
            <div className="camp-runner-next-step">
              <h3>Agent work</h3>
              <p>
                {verified
                  ? 'Verified by completed native work.'
                  : 'Choose a Room and Agent to start work. Running a sample is optional.'}
              </p>
              {user.role === 'admin' && !verified && (
                <Button
                  onClick={() =>
                    void team.navigate({
                      app: 'settings',
                      section: 'readiness',
                    })
                  }
                >
                  Getting Ready
                </Button>
              )}
              {canTest && (!verified || lockedRoomId) ? (
                <Button
                  ref={verificationAction}
                  variant="text"
                  hidden={open}
                  onClick={() => {
                    task.resume();
                    setOpen(true);
                  }}
                >
                  {lockedRoomId ? 'Resume Verification…' : 'Verify Runner…'}
                </Button>
              ) : (
                <Button
                  variant="text"
                  onClick={() => void team.navigate({ app: 'agents' })}
                >
                  Open Agents
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {open && (
        <form
          className="camp-runner-verification"
          aria-label="Runner verification"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pending && canSubmit)
              void task.start(admitted ? lockedRoomId : roomId);
          }}
        >
          <Select
            label="Room"
            value={roomId}
            autoFocus={!lockedRoomId}
            disabled={pending || Boolean(lockedRoomId)}
            onChange={(event) => setChoice(event.target.value)}
          >
            <option value="" disabled>
              Choose a Room
            </option>
            {rooms?.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </Select>
          <p>
            {admitted
              ? 'Open the saved sample task to see its result.'
              : 'Creates an Assistant shared with this Room. Uses the Server model to create and check a sample file.'}
          </p>
          {!admitted && !runner.online && (
            <p>The sample will wait for this Runner to reconnect.</p>
          )}
          {roomsRead.error && (
            <p className="app-error" role="alert">
              {roomsRead.error}{' '}
              <Button onClick={() => void roomsRead.refresh()}>
                Retry Rooms
              </Button>
            </p>
          )}
          {!rooms && !roomsRead.error && <p role="status">Loading Rooms…</p>}
          {lockedRoomId && rooms && !roomId && !admitted && (
            <p role="status">The Room saved for this sample is unavailable.</p>
          )}
          {rooms?.length === 0 && (
            <Button
              type="button"
              onClick={() =>
                void team.navigate({ app: 'workspace', roomId: '' })
              }
            >
              Create a Room in Discussion…
            </Button>
          )}
          <div className="app-actions">
            <Button
              primary
              type="submit"
              autoFocus={Boolean(lockedRoomId)}
              disabled={pending || !canSubmit}
            >
              {pending
                ? 'Starting…'
                : admitted
                  ? 'Open Task'
                  : lockedRoomId
                    ? 'Retry Sample'
                    : 'Run Sample'}
            </Button>
            {task.receipt.runId && !task.finished && (
              <Button
                type="button"
                disabled={pending}
                onClick={() => void task.check()}
              >
                Check Task Status
              </Button>
            )}
            {(task.receipt.phase === 'rejected' || task.finished) && (
              <Button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (task.restart()) setChoice('');
                }}
              >
                Start Another Sample
              </Button>
            )}
            <Button
              type="button"
              onClick={() => {
                task.dismiss();
                setOpen(false);
                requestAnimationFrame(() =>
                  verificationAction.current?.focus(),
                );
              }}
            >
              Back
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p className="app-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
