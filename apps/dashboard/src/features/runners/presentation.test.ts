import { describe, expect, it } from 'vitest';
import type { Runner, SourceImport } from './api';
import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import {
  importPending,
  mergeImportStatus,
  runnerQueueMessage,
  runnerSetupCommand,
  runnerRuntime,
  runnerAdapters,
  runnerStatus,
} from './presentation';

const runner: Runner = {
  id: 'runner-a',
  name: 'Build machine',
  enabled: true,
  revoked: false,
  online: true,
  lastSeenAt: '',
  runtime: 'fixture',
  capabilities: { executor: 'fixture', ready: true, slots: 1 },
};
const sourceImport: SourceImport = {
  id: 'import-a',
  runnerId: 'runner-a',
  sourceId: 'source-a',
  sourceAlias: 'Notes',
  roomName: 'Working notes',
  status: 'capturing',
  createdAt: '',
  updatedAt: '2026-10-28T10:00:00Z',
};

describe('remote execution facts', () => {
  it('includes the required Runner name as one literal shell argument', () => {
    expect(
      runnerSetupCommand('https://camp.example', "Studio's $(touch unsafe)"),
    ).toBe(
      "./camp runner setup --server 'https://camp.example' --name 'Studio'\\''s $(touch unsafe)'",
    );
  });
  it('labels a test executor independently from connection and readiness', () => {
    expect(runnerRuntime(runner)).toBe('Test executor');
    expect(runnerStatus(runner)).toBe('Online');
    expect(runnerRuntime({ ...runner, runtime: 'native' })).toBe(
      'Test executor',
    );
    expect(runnerStatus({ ...runner, online: false })).toBe('Offline');
    expect(
      runnerStatus({
        ...runner,
        capabilities: { ...runner.capabilities, ready: false },
      }),
    ).toBe('Needs attention');
  });
  it('keeps revoked access distinct from an offline node that can receive queued work', () => {
    expect(runnerQueueMessage({ ...runner, online: false })).toContain(
      'queues here',
    );
    expect(
      runnerQueueMessage({ ...runner, revoked: true, online: false }),
    ).toContain('Choose another Runner');
    expect(
      runnerStatus({ ...runner, revoked: true, enabled: false, online: false }),
    ).toBe('Access revoked');
    expect(runnerQueueMessage(undefined)).toContain('Choose a Runner');
  });
  it('uses adapter facts instead of a machine name or assumed LayerFS version', () => {
    const native: Runner = {
      ...runner,
      runtime: 'native',
      capabilities: {
        executor: 'native',
        ready: true,
        layerfsVersion: 'legacy',
      },
    };
    expect(runnerRuntime(native)).toBe('Native execution');
    expect(
      runnerRuntime({
        ...native,
        capabilities: {
          ...native.capabilities,
          workspace: 'native-local',
          sandbox: 'seatbelt',
        },
      }),
    ).toBe('Mac native');
    expect(
      runnerRuntime({
        ...native,
        capabilities: {
          ...native.capabilities,
          workspace: 'layerfs',
          sandbox: 'linux-container',
        },
      }),
    ).toBe('Linux native');
  });
  it('recognizes hybrid Mac facts and only displays an applicable reported LayerFS version', () => {
    const hybrid: Runner = {
      ...runner,
      runtime: 'native',
      capabilities: {
        executor: 'native',
        workspace: 'native-layerfs-worker',
        sandbox: 'seatbelt',
        checkpoint: 'layerfs-disposable+native-capture',
        layerfsVersion: '1.1.0',
      },
    };
    expect(runnerRuntime(hybrid)).toBe('Mac native');
    expect(runnerAdapters(hybrid)).toEqual({
      workspace: 'Native directory with LayerFS worker',
      sandbox: 'Seatbelt',
      checkpoint: 'LayerFS checkpoint and native capture',
      layerfsVersion: '1.1.0',
    });
    expect(
      runnerAdapters({
        ...hybrid,
        capabilities: {
          workspace: 'native-local',
          checkpoint: 'local-capture',
          layerfsVersion: 'legacy',
        },
      }).layerfsVersion,
    ).toBeUndefined();
    expect(
      runnerAdapters({
        ...hybrid,
        capabilities: { workspace: 'future-workspace' },
      }),
    ).toMatchObject({
      workspace: 'Unrecognized adapter',
      layerfsVersion: undefined,
    });
    expect(runnerAdapters({ ...hybrid, capabilities: {} })).toEqual({
      workspace: '',
      sandbox: '',
      checkpoint: '',
      layerfsVersion: undefined,
    });
  });
});

describe('import response ordering', () => {
  it('cannot roll a cancellation or published import back to active after a late poll', () => {
    for (const status of [
      'cancelled',
      'succeeded',
      'failed',
      'interrupted',
    ] as const) {
      const final = { ...sourceImport, status };
      expect(
        mergeImportStatus(final, {
          ...sourceImport,
          updatedAt: '2026-10-28T10:00:10Z',
        }),
      ).toBe(final);
      expect(importPending(final)).toBe(false);
    }
  });
  it('recognizes only the four Runner outcomes across Run and capture progress', () => {
    for (const status of ['succeeded', 'failed', 'cancelled', 'interrupted'])
      expect(isRunnerResultStatus(status), status).toBe(true);
    for (const status of [
      'queued',
      'preparing',
      'running',
      'checking',
      'capturing',
      'uploading',
      'cancelling',
      'completed',
      'confirming',
    ])
      expect(isRunnerResultStatus(status), status).toBe(false);
  });
  it('accepts a confirmed result after an unfamiliar capture status', () => {
    const unknown = {
      ...sourceImport,
      status: 'confirming' as SourceImport['status'],
    };
    const finished = { ...sourceImport, status: 'interrupted' as const };
    expect(importPending(unknown)).toBe(false);
    expect(mergeImportStatus(unknown, finished)).toBe(finished);
    expect(mergeImportStatus(finished, unknown)).toBe(finished);
  });
  it('retains the latest import across variable precision server timestamps', () => {
    const earlier = {
      ...sourceImport,
      updatedAt: '2026-10-28T10:00:00.1234567Z',
    };
    const later = {
      ...sourceImport,
      status: 'uploading' as const,
      updatedAt: '2026-10-28T10:00:00.123456789Z',
    };
    expect(mergeImportStatus(earlier, later)).toBe(later);
    expect(mergeImportStatus(later, earlier)).toBe(later);
  });

  it('keeps newer progress while allowing a different explicitly requested import', () => {
    const upload = {
      ...sourceImport,
      status: 'uploading' as const,
      updatedAt: '2026-10-28T10:00:05Z',
    };
    expect(mergeImportStatus(upload, sourceImport)).toBe(upload);
    expect(
      mergeImportStatus(upload, { ...sourceImport, id: 'new-import' }).id,
    ).toBe('new-import');
  });
});
