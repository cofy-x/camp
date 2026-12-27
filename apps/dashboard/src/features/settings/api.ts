import { APIError, request } from '../../shared/api/http';

export interface ModelSettings {
  model: string;
  reasoningEffort?: '' | 'off' | 'low' | 'high' | 'max';
  baseUrl: string;
  maxTokens: number;
  maxSteps: number;
  timeoutSeconds: number;
  apiKeyConfigured: boolean;
  revision: string;
  fields: Record<
    string,
    {
      source: 'environment' | 'env-file' | 'managed' | 'default';
      overridden: boolean;
    }
  >;
}

export interface Readiness {
  ready: boolean;
  checkedAt: string;
  components: {
    id: string;
    label: string;
    issue?: 'runner_not_connected' | 'runner_unavailable';
    status: 'ready' | 'missing' | 'error' | 'unknown';
    checkedAt?: string;
    lastSuccessAt?: string;
    lastFailureAt?: string;
    lastSuccess?: string;
    lastFailure?: string;
    detail: string;
  }[];
}

export interface EnvironmentSettings {
  platform: string;
  nodeVersion: string;
  packageManager: string;
  commandNetwork: boolean;
  concurrency: number;
  checks: string;
  limits: Record<string, number>;
}

export interface StorageSettings {
  dataDirectory: string;
  files: string;
  versions: string;
  backups: string;
  importRoots: string[];
}

export interface ModelConnectionDiagnostic {
  status: 'ready' | 'missing' | 'error' | 'unknown';
  detail: string;
  checkedAt?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastSuccess?: string;
  lastFailure?: string;
}

export const modelSettingsPath = '/settings/models';

export const settingsApi = {
  testModelConnection: () =>
    request<ModelConnectionDiagnostic>(`${modelSettingsPath}/test`, {
      method: 'POST',
      json: {},
    }),
  saveModel: async (
    value: Partial<
      Pick<
        ModelSettings,
        | 'model'
        | 'baseUrl'
        | 'reasoningEffort'
        | 'maxTokens'
        | 'maxSteps'
        | 'timeoutSeconds'
      >
    > & { apiKey?: string; clearApiKey?: boolean },
  ) => {
    try {
      const saved = await request<ModelSettings>(modelSettingsPath, {
        method: 'PATCH',
        json: value,
      });
      return { saved, auditWarning: '' };
    } catch (error) {
      if (
        error instanceof APIError &&
        error.code === 'settings_audit_failed' &&
        error.saved
      ) {
        return {
          saved: error.saved as ModelSettings,
          auditWarning: error.message,
        };
      }
      throw error;
    }
  },
};
