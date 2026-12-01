import { request } from '../../shared/api/http';

export interface EnvironmentCheck {
  name: string;
  script?: string;
  arguments?: string[];
  directory?: string;
}

export interface Environment {
  kind?: 'node' | 'command';
  nodeVersion?: string;
  packageManager?: string;
  checks?: EnvironmentCheck[] | null;
}

export interface Resource {
  id: string;
  name: string;
  sourcePath: string;
  currentCommit: string;
  environment: Environment | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export function importResource(name: string, path: string) {
  return request<{ resource: Resource }>('/resources', {
    method: 'POST',
    json: { name, path },
  });
}

export function readResource(resourceId: string, signal?: AbortSignal) {
  return request<{ resource: Resource }>(
    `/resources/${encodeURIComponent(resourceId)}`,
    { signal },
  );
}

export function saveResource(
  resourceId: string,
  value: {
    expectedRevision: number;
    name?: string;
    environment?: Environment | null;
  },
) {
  return request<{ resource: Resource }>(
    `/resources/${encodeURIComponent(resourceId)}`,
    {
      method: 'PATCH',
      json: value,
    },
  );
}
