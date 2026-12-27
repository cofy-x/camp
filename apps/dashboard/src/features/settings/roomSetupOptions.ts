import type { ExecutionDefaults, Runner } from '../runners/api';
import type { Agent, Room } from '../workspace/api';

export function roomSetupOptions(
  room: Pick<Room, 'runnerId' | 'defaultAgentId'>,
  members: Agent[],
  runners: Runner[],
  defaults: ExecutionDefaults,
  userId: string,
  preferredRunnerId?: string,
) {
  const online = runners.filter(
    (runner) =>
      runner.enabled &&
      !runner.revoked &&
      runner.online &&
      runner.capabilities.ready,
  );

  // The personal default applies when creating an Agent only. Existing
  // routes still require the Server's membership and permission check.
  const choices = members
    .filter((agent) => agent.enabled)
    .map((agent) => {
      const id =
        agent.preferredRunnerId ||
        (!agent.ownerUserId && (room.runnerId || defaults.teamRunnerId));
      return {
        agent,
        runner: runners.find((runner) => runner.id === id),
        online: online.some((runner) => runner.id === id),
      };
    });
  const suggested =
    choices.find(
      ({ agent, online }) => online && agent.ownerUserId === userId,
    ) ??
    choices.find(
      ({ agent, online }) => online && agent.id === room.defaultAgentId,
    ) ??
    choices.find((choice) => choice.online) ??
    choices[0];
  const available = online.filter(
    (runner) => runner.ownerUserId === userId || runner.teamShared,
  );
  const preferred =
    available.find((runner) => runner.id === preferredRunnerId) ??
    available.find((runner) => runner.id === defaults.personalRunnerId) ??
    available.find((runner) => runner.ownerUserId === userId) ??
    available[0];
  return { choices, suggested, available, preferred };
}

// Only propose Agents with a known route. Joining never changes an Agent's
// preferred machine, Runner permissions or registered source directories.
export function reusableAgents(
  agents: Agent[],
  members: Agent[],
  available: Runner[],
  userId: string,
  preferred: Runner,
) {
  const joined = new Set(members.map((member) => member.id));
  return agents
    .flatMap((agent) => {
      if (
        !agent.enabled ||
        agent.ownerUserId !== userId ||
        joined.has(agent.id)
      )
        return [];
      const runner = available.find(
        (runner) => runner.id === agent.preferredRunnerId,
      );
      return runner ? [{ agent, runner }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.runner.id === preferred.id) -
        Number(a.runner.id === preferred.id),
    );
}
