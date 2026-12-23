import { Button, type DesktopAPI } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { TaskAutomation } from '../automation/TaskAutomation';
import type { Task } from './api';

export function TaskSetup({
  task,
  manage,
  desktop,
}: {
  task: Task;
  manage: boolean;
  desktop: DesktopAPI;
}) {
  const team = useTeam();
  return (
    <div className="collaboration-tab-content">
      <section aria-label="Collaboration participants">
        <h3>Participants</h3>
        <ul className="collaboration-roster">
          {task.participants.map(({ agent, runnerName }) => (
            <li key={agent.id}>
              <strong>{agent.name}</strong>
              <span>{runnerName}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Collaboration allowance">
        <h3>Allowance</h3>
        <dl className="collaboration-allowance">
          <dt>Turns</dt>
          <dd>
            {task.turnsUsed} / {task.maxTurns}
          </dd>
          <dt>Model requests</dt>
          <dd>
            {task.modelRequestsUsed} / {task.maxModelRequests}
          </dd>
        </dl>
      </section>
      {task.previousDraftCommit && (
        <Button
          onClick={() =>
            void team.navigate({
              app: 'library',
              resourceId: task.resourceId,
              commit: task.previousDraftCommit,
              contextRoomId: task.roomId,
            })
          }
        >
          Open Previous Task Draft
        </Button>
      )}
      <TaskAutomation task={task} manage={manage} desktop={desktop} />
    </div>
  );
}
