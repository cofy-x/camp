import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIError } from '../../shared/api/http';
import { runnersApi, type SourceImport } from '../runners/api';
import {
  parseImportReceipt,
  readImportReceipt,
  saveImportReceipt,
  submitImport,
  type ImportReceipt,
} from './sourceImportState';

const record: ImportReceipt = {
  input: {
    requestId: 'stable-request',
    runnerId: 'runner-a',
    sourceId: 'source-a',
    expectedSourceRevision: 'mapping-digest',
    roomName: 'Notes',
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recovering source import receipts', () => {
  it('retains the exact request identity and mapping revision before a receipt is known', () => {
    expect(parseImportReceipt(JSON.stringify(record))).toEqual(record);
    expect(
      parseImportReceipt(JSON.stringify({ ...record, importId: 'receipt' })),
    ).toEqual({ ...record, importId: 'receipt' });
    expect(
      parseImportReceipt(JSON.stringify({ importId: 'known-import' })),
    ).toEqual({ importId: 'known-import' });
  });
  it('rejects malformed persisted input without sending an unconstrained source path', () => {
    expect(parseImportReceipt('{')).toBeNull();
    for (const input of [
      undefined,
      { ...record.input, requestId: '' },
      { ...record.input, expectedSourceRevision: 3 },
      { ...record.input, sourceId: undefined, sourcePath: '/home/private' },
    ])
      expect(parseImportReceipt(JSON.stringify({ input }))).toBeNull();
  });
  it('keeps ambiguous requests through window remounts even when browser storage fails, isolated per person', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('Blocked');
      },
      setItem: () => {
        throw new Error('Full');
      },
      removeItem: () => {},
    });
    saveImportReceipt('owner', record);
    expect(readImportReceipt('owner')).toEqual(record);
    expect(readImportReceipt('other-member')).toBeNull();
    saveImportReceipt('owner', null);
    expect(readImportReceipt('owner')).toBeNull();
  });
});

describe.each(['original first', 'replay first'] as const)(
  'overlapping source import replies, %s',
  (order) => {
    it.each([
      ['refused', 'refused', 'clear'],
      ['uncertain', 'refused', 'frozen'],
      ['refused', 'uncertain', 'frozen'],
      ['accepted', 'refused', 'admitted'],
      ['refused', 'accepted', 'admitted'],
      ['uncertain', 'accepted', 'admitted'],
    ] as const)(
      'preserves the correct receipt for original %s and replay %s',
      async (original, replay, expected) => {
        const actor = 'ordering';
        saveImportReceipt(actor, null);
        const input = { ...record.input! };
        const accepted: SourceImport = {
          id: 'admitted-import',
          runnerId: input.runnerId,
          sourceId: input.sourceId,
          roomName: input.roomName,
          sourceAlias: 'Notes',
          status: 'queued',
          createdAt: '2026-12-12T00:00:00Z',
          updatedAt: '2026-12-12T00:00:00Z',
        };
        type Outcome = 'accepted' | 'refused' | 'uncertain';
        const replies: ((outcome: Outcome) => void)[] = [];
        const post = vi.spyOn(runnersApi, 'importSource').mockImplementation(
          () =>
            new Promise((resolve, reject) => {
              replies.push((outcome) => {
                if (outcome === 'accepted') resolve({ sourceImport: accepted });
                else if (outcome === 'refused')
                  reject(new APIError('Room exists.', 409, 'name_conflict'));
                else reject(new APIError('No response.', 0, 'network_error'));
              });
            }),
        );
        const submit = () => submitImport(actor, input).catch(() => {});
        const attempts = [submit(), submit()];
        const outcomes = [original, replay];
        const first = order === 'original first' ? 0 : 1;
        const second = 1 - first;
        replies[first](outcomes[first]);
        await attempts[first];
        expect(readImportReceipt(actor)?.input).toBe(input);
        replies[second](outcomes[second]);
        await attempts[second];
        if (expected === 'admitted')
          expect(readImportReceipt(actor)).toEqual({
            input,
            importId: accepted.id,
          });
        else if (expected === 'clear')
          expect(readImportReceipt(actor)).toBeNull();
        else {
          expect(readImportReceipt(actor)).toEqual({ input });
          const check = submit();
          replies[2]('refused');
          await check;
          expect(readImportReceipt(actor)).toBeNull();
        }
        expect(post.mock.calls).toEqual(
          Array(expected === 'frozen' ? 3 : 2).fill([input]),
        );
      },
    );
  },
);
