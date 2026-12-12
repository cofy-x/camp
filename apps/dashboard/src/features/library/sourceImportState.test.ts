import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIError } from '../../shared/api/http';
import { runnersApi, type SourceImport } from '../runners/api';
import {
  currentImportSources,
  parseImportState,
  readImportReceipt,
  readImportState,
  saveImportState,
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
    expect(parseImportState(JSON.stringify(record))).toEqual(record);
    expect(
      parseImportState(JSON.stringify({ ...record, importId: 'receipt' })),
    ).toEqual({ ...record, importId: 'receipt' });
    expect(
      parseImportState(JSON.stringify({ importId: 'known-import' })),
    ).toEqual({ importId: 'known-import' });
  });
  it('restores an editable refusal without carrying a submission identity', () => {
    const draft = {
      runnerId: 'r',
      sourceId: 's',
      roomName: 'Edited',
      error: 'Name is already taken.',
    };
    expect(parseImportState(JSON.stringify({ draft }))).toEqual({ draft });
    expect(
      parseImportState(JSON.stringify({ draft, input: record.input })),
    ).toEqual(record);
    expect(
      parseImportState(JSON.stringify({ draft, importId: 'admitted' })),
    ).toEqual({ importId: 'admitted' });
    expect(
      parseImportState(JSON.stringify({ draft: { ...draft, error: 9 } })),
    ).toBeNull();
  });
  it('rejects malformed persisted input without sending an unconstrained source path', () => {
    expect(parseImportState('{')).toBeNull();
    for (const input of [
      undefined,
      { ...record.input, requestId: '' },
      { ...record.input, expectedSourceRevision: 3 },
      { ...record.input, sourceId: undefined, sourcePath: '/home/private' },
    ])
      expect(parseImportState(JSON.stringify({ input }))).toBeNull();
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
    saveImportState('owner', record);
    expect(readImportReceipt('owner')).toEqual(record);
    expect(readImportReceipt('other-member')).toBeNull();
    saveImportState('owner', null);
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
      ['source refused', 'refused', 'clear'],
      ['source refused', 'uncertain', 'frozen'],
      ['source refused', 'accepted', 'admitted'],
    ] as const)(
      'preserves the correct receipt for original %s and replay %s',
      async (original, replay, expected) => {
        const actor = 'ordering';
        saveImportState(actor, null);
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
        const catalog = [
          {
            id: input.sourceId,
            alias: 'Notes',
            revision: input.expectedSourceRevision,
            available: true,
          },
        ];
        const fresh = [{ ...catalog[0], revision: 'different-revision' }];
        type Outcome = 'accepted' | 'refused' | 'uncertain' | 'source refused';
        const replies: ((outcome: Outcome) => void)[] = [];
        const post = vi.spyOn(runnersApi, 'importSource').mockImplementation(
          () =>
            new Promise((resolve, reject) => {
              replies.push((outcome) => {
                if (outcome === 'accepted') resolve({ sourceImport: accepted });
                else if (outcome === 'refused')
                  reject(new APIError('Room exists.', 409, 'name_conflict'));
                else if (outcome === 'source refused')
                  reject(
                    new APIError(
                      'Source unavailable.',
                      409,
                      'source_unavailable',
                    ),
                  );
                else reject(new APIError('No response.', 0, 'network_error'));
              });
            }),
        );
        const submit = () =>
          submitImport(actor, input, catalog).catch(() => {});
        // A replay may already see an independently refreshed catalog.
        const attempts = [
          submit(),
          submitImport(actor, input, fresh).catch(() => {}),
        ];
        const outcomes = [original, replay];
        const first = order === 'original first' ? 0 : 1;
        const second = 1 - first;
        replies[first](outcomes[first]);
        await attempts[first];
        expect(readImportReceipt(actor)?.input).toBe(input);
        replies[second](outcomes[second]);
        await attempts[second];
        expect(currentImportSources(fresh)).toBe(fresh);
        expect(currentImportSources(catalog)).toBe(
          expected === 'clear' && original === 'source refused'
            ? undefined
            : catalog,
        );
        if (expected === 'admitted')
          expect(readImportReceipt(actor)).toEqual({
            input,
            importId: accepted.id,
          });
        else if (expected === 'clear') {
          expect(readImportReceipt(actor)).toBeNull();
          expect(readImportState(actor)).toEqual({
            draft: {
              runnerId: input.runnerId,
              sourceId: input.sourceId,
              roomName: input.roomName,
              error: 'Room exists.',
            },
          });
        } else {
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

it('a retired import cannot reject the source catalog or replace the newer selection', async () => {
  const actor = 'superseded';
  const input = { ...record.input! };
  const catalog = [
    {
      id: input.sourceId,
      alias: 'Updated source',
      revision: input.expectedSourceRevision,
      available: true,
    },
  ];
  vi.spyOn(runnersApi, 'importSource').mockRejectedValue(
    new APIError('Source changed.', 409, 'revision_conflict'),
  );
  const pending = submitImport(actor, input, catalog);
  const selected = { importId: 'selected-import' };
  saveImportState(actor, selected);
  await pending;
  expect(readImportReceipt(actor)).toBe(selected);
  expect(currentImportSources(catalog)).toBe(catalog);
});
