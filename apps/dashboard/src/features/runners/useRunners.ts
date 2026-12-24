import { useCallback } from 'react';
import { useRead } from '../../shared/reads/useRead';
import type { EnrollmentRecord, Runner, RunnerSource } from './api';

export function useRunners() {
  const {
    data,
    loading,
    error,
    refresh: refreshRead,
  } = useRead<{ runners: Runner[] }>('/runners');
  const refresh = useCallback(() => void refreshRead(), [refreshRead]);
  return {
    runners: data?.runners ?? [],
    loading,
    error,
    refresh,
  };
}

export function useRunnerSources(runnerId: string | undefined, enabled = true) {
  return useRead<{ sources: RunnerSource[] }>(
    runnerId ? `/runners/${encodeURIComponent(runnerId)}/sources` : null,
    { enabled },
  );
}

export function useRunnerEnrollments(enabled: boolean) {
  return useRead<{ enrollments: EnrollmentRecord[] }>('/runner-enrollments', {
    enabled,
  });
}
