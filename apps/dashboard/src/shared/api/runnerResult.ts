// Run and source capture share the terminal outcomes in runnerprotocol.ValidResultStatus.
const resultStatuses = [
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
] as const;

export type RunnerResultStatus = (typeof resultStatuses)[number];

export function isRunnerResultStatus(
  status: string,
): status is RunnerResultStatus {
  return resultStatuses.some((result) => result === status);
}
