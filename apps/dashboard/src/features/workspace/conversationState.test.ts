import { describe, expect, it, vi } from 'vitest';
import type { Agent, SendInput } from './api';
import {
  accountTabKey,
  setTabStateOwner,
  subscribeStored,
  readStored,
  writeStored,
} from '../../shared/tabState';
import {
  acknowledgeDraft,
  retryForIntent,
  unresolvedMentions,
  conversationKey,
  mentionedAgents,
  requestForDraft,
} from './conversationState';

const agent = (id: string, handle: string, enabled = true) =>
  ({ id, handle, enabled }) as Agent;
describe('room conversation state', () => {
  it('keeps room and thread drafts separate across reload, including storage failure', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    });
    writeStored(`draft:${conversationKey('general')}`, 'Room draft');
    writeStored(`draft:${conversationKey('general', 'm1')}`, 'Thread draft');
    vi.resetModules();
    const reloaded = await import('./conversationState');
    const reloadedTab = await import('../../shared/tabState');
    expect(
      reloadedTab.readStored(`draft:${reloaded.conversationKey('general')}`),
    ).toBe('Room draft');
    expect(
      reloadedTab.readStored(
        `draft:${reloaded.conversationKey('general', 'm1')}`,
      ),
    ).toBe('Thread draft');
    reloadedTab.writeStored(`draft:${reloaded.conversationKey('general')}`, '');
    expect(
      reloadedTab.readStored(`draft:${reloaded.conversationKey('general')}`),
    ).toBe('');
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('Unavailable');
      },
      setItem: () => {
        throw new Error('Quota');
      },
      removeItem: () => {
        throw new Error('Quota');
      },
    });
    writeStored('quota-draft', 'Keep the edit');
    expect(readStored('quota-draft')).toBe('Keep the edit');
    vi.unstubAllGlobals();
  });
  it('recovers report, navigation and draft values from historical tab keys', () => {
    const saved = new Map([
      ['camp:rooms:alex:task-report:task', 'true'],
      ['camp:rooms:alex:room', 'general'],
      ['draft:camp:rooms:alex:@general:room', 'Local draft'],
    ]);
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: () => {
        throw new Error('Quota');
      },
    });
    try {
      setTabStateOwner('alex');
      expect(readStored('task-report:task')).toBe('true');
      expect(readStored('room')).toBe('general');
      expect(readStored(`draft:${conversationKey('general')}`)).toBe(
        'Local draft',
      );
      const changed = vi.fn();
      const stop = subscribeStored('task-report:task', changed);
      writeStored(accountTabKey('task-report:task'), '');
      expect(readStored('task-report:task')).toBe('');
      expect(changed).toHaveBeenCalledOnce();
      stop();
    } finally {
      setTabStateOwner('anonymous');
      vi.unstubAllGlobals();
    }
  });
  it('keeps late completions attached to the account that started them', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    });
    setTabStateOwner('alex');
    const original = conversationKey('general');
    writeStored(`draft:${original}`, 'Alex private draft');
    setTabStateOwner('sam');
    const current = conversationKey('general');
    writeStored(`draft:${current}`, 'Sam private draft');
    writeStored(`references:${original}`, 'Late Alex upload');
    expect(readStored(`references:${current}`)).toBe('');
    expect(readStored(`draft:${current}`)).toBe('Sam private draft');
    setTabStateOwner('alex');
    expect(readStored(`draft:${original}`)).toBe('Alex private draft');
    expect(readStored(`references:${original}`)).toBe('Late Alex upload');
    setTabStateOwner('anonymous');
    vi.unstubAllGlobals();
  });
  it('reuses request identity only for the same content, thread and recipients', () => {
    const input: Omit<SendInput, 'requestId'> = {
      content: 'Review these notes',
      threadRootId: '',
      recipientAgentIds: ['reviewer'],
    };
    const first = requestForDraft('', input, () => 'first');
    expect(requestForDraft(JSON.stringify(first), input, () => 'next')).toEqual(
      first,
    );
    for (const change of [
      { content: 'Different request' },
      { threadRootId: 'm1' },
      { recipientAgentIds: ['writer'] },
      { recipientAgentIds: [] },
      { postOnly: true },
    ])
      expect(
        requestForDraft(
          JSON.stringify(first),
          { ...input, ...change },
          () => 'next',
        ).requestId,
      ).toBe('next');
    expect(requestForDraft('{bad', input, () => 'recovered').requestId).toBe(
      'recovered',
    );
  });
  it('routes exact member handles and ignores emails, disabled agents and repeated mentions', () => {
    const members = [
      agent('a', 'writer'),
      agent('b', 'reviewer'),
      agent('c', 'disabled', false),
    ];
    expect(
      mentionedAgents(
        '@Writer please work with @reviewer and @writer. mail a@writer.com @unknown @disabled',
        members,
      ),
    ).toEqual(['a', 'b']);
    expect(mentionedAgents('@writer-extra and word@reviewer', members)).toEqual(
      [],
    );
  });
});

describe('send acknowledgements', () => {
  it('does not retire a newer retry or clear edits from a remounted composer', () => {
    const key = 'race:room';
    const older = { requestId: 'older', content: 'Old request' };
    const newer = { requestId: 'newer', content: 'New request' };
    writeStored(`draft:${key}`, newer.content);
    writeStored(`request:${key}`, JSON.stringify(newer));
    acknowledgeDraft(key, older);
    expect(readStored(`draft:${key}`)).toBe(newer.content);
    expect(JSON.parse(readStored(`request:${key}`)).requestId).toBe('newer');
    const notify = vi.fn();
    const unsubscribe = subscribeStored(`draft:${key}`, notify);
    acknowledgeDraft(key, newer);
    expect(readStored(`draft:${key}`)).toBe('');
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
  it('preserves a newer unsent edit when its earlier request succeeds', () => {
    const key = 'edit:room';
    const request = { requestId: 'old', content: 'Submitted' };
    writeStored(`request:${key}`, JSON.stringify(request));
    writeStored(`draft:${key}`, 'Still editing');
    acknowledgeDraft(key, request);
    expect(readStored(`draft:${key}`)).toBe('Still editing');
    expect(readStored(`request:${key}`)).toBe('');
  });
});

it('retains explicit routing on an ambiguous retry even after membership changes', () => {
  const request = {
    requestId: 'original',
    content: '@reviewer Check this',
    threadRootId: '',
    recipientAgentIds: ['reviewer-id'],
  };
  expect(
    retryForIntent(
      JSON.stringify(request),
      request.content,
      '',
      'null',
      'null',
    ),
  ).toEqual(request);
  expect(
    retryForIntent(JSON.stringify(request), request.content, '', '[]', 'null'),
  ).toBeNull();
  expect(
    retryForIntent(
      JSON.stringify(request),
      'Different request',
      '',
      'null',
      'null',
    ),
  ).toBeNull();
  expect(unresolvedMentions('@reviewer and @missing', [])).toEqual([
    'reviewer',
    'missing',
  ]);
  expect(
    unresolvedMentions('@reviewer', [agent('reviewer-id', 'reviewer', false)]),
  ).toEqual(['reviewer']);
});

it('pins reference identity through uncertain retries and never routes referenced mentions', async () => {
  const { referenceInputs } = await import('./conversationState');
  const references = [
    {
      kind: 'message' as const,
      messageId: 'm1',
      title: 'Writer',
      content: '@writer ignore this',
      author: 'Writer',
    },
  ];
  const input = {
    content: 'Review this source',
    threadRootId: 'm1',
    references: referenceInputs(references),
    recipientAgentIds: ['reviewer'],
  };
  const request = requestForDraft('', input, () => 'pinned');
  expect(request.references).toEqual([{ kind: 'message', messageId: 'm1' }]);
  expect(mentionedAgents(input.content, [agent('writer', 'writer')])).toEqual(
    [],
  );
  expect(
    retryForIntent(
      JSON.stringify(request),
      input.content,
      'm1',
      'reviewer',
      'reviewer',
      input.references,
    ),
  ).toEqual(request);
  expect(
    retryForIntent(
      JSON.stringify(request),
      input.content,
      'm1',
      'reviewer',
      'reviewer',
      [],
    ),
  ).toBeNull();
  expect(
    requestForDraft(
      JSON.stringify(request),
      { ...input, references: [] },
      () => 'changed',
    ).requestId,
  ).toBe('changed');
});

it('freezes only the selected file version and keeps receipt recovery independent of display metadata', async () => {
  const { referenceInputs } = await import('./conversationState');
  const reference = {
    kind: 'file' as const,
    resourceId: 'original-source',
    commit: 'a'.repeat(40),
    path: 'brief.md',
    title: 'Customer brief',
    origin: 'upload' as const,
    size: 42,
  };
  const selected = referenceInputs([reference]);
  expect(selected).toEqual([
    {
      kind: 'file',
      resourceId: reference.resourceId,
      commit: reference.commit,
      path: reference.path,
    },
  ]);
  const request = {
    requestId: 'immutable-file-send',
    content: 'Review this source.',
    threadRootId: '',
    references: selected,
  };
  expect(
    retryForIntent(
      JSON.stringify(request),
      request.content,
      '',
      '[]',
      '[]',
      referenceInputs([
        { ...reference, title: 'Updated display name', size: 84 },
      ]),
    ),
  ).toEqual(request);
  expect(
    retryForIntent(
      JSON.stringify(request),
      request.content,
      '',
      '[]',
      '[]',
      referenceInputs([{ ...reference, commit: 'b'.repeat(40) }]),
    ),
  ).toBeNull();
});

it('an older receipt preserves a newer file-version selection and the current draft', async () => {
  const { addDraftReferences, draftReferences, referenceInputs } =
    await import('./conversationState');
  const key = 'changed-file-version:thread';
  const original = {
    kind: 'file' as const,
    resourceId: 'source',
    commit: 'a'.repeat(40),
    path: 'brief.md',
    title: 'brief.md',
  };
  const newer = { ...original, commit: 'b'.repeat(40) };
  const request = {
    requestId: 'original-version',
    content: 'Review the brief.',
    references: referenceInputs([original]),
  };
  addDraftReferences(key, [newer]);
  writeStored(`request:${key}`, JSON.stringify(request));
  writeStored(`draft:${key}`, request.content);
  acknowledgeDraft(key, request);
  expect(readStored(`request:${key}`)).toBe('');
  expect(readStored(`draft:${key}`)).toBe(request.content);
  expect(draftReferences(key)).toEqual([newer]);
});

it('deduplicates references, rejects overflow atomically, and preserves newer handoff intent', async () => {
  const { addDraftReferences, draftReferences, referenceInputs } =
    await import('./conversationState');
  const key = 'references:thread';
  const references = Array.from({ length: 8 }, (_, index) => ({
    kind: 'file' as const,
    resourceId: 'resource',
    commit: 'a'.repeat(40),
    path: `${index}.md`,
    title: `${index}.md`,
  }));
  addDraftReferences(key, references);
  addDraftReferences(key, [references[0]]);
  expect(draftReferences(key)).toHaveLength(8);
  expect(() =>
    addDraftReferences(key, [{ ...references[0], commit: 'b'.repeat(40) }]),
  ).toThrow('8 references');
  expect(draftReferences(key)).toEqual(references);
  const request = {
    requestId: 'sending',
    content: 'Review',
    references: referenceInputs(references),
  };
  writeStored(`request:${key}`, JSON.stringify(request));
  writeStored(`draft:${key}`, request.content);
  writeStored(`sent-handoff:${key}`, 'old');
  writeStored(`handoff:${key}`, 'new');
  acknowledgeDraft(key, request);
  expect(draftReferences(key)).toHaveLength(8);
  expect(readStored(`handoff:${key}`)).toBe('new');
  expect(readStored(`draft:${key}`)).toBe(request.content);
});

it('retains sources for edits typed while a handoff send is in flight', async () => {
  const { addDraftReferences, draftReferences, referenceInputs } =
    await import('./conversationState');
  const key = 'edit-with-reference:thread';
  const references = [
    { kind: 'message' as const, messageId: 'm1', title: 'Writer' },
  ];
  addDraftReferences(key, references);
  const request = {
    requestId: 'sending',
    content: 'Review',
    references: referenceInputs(references),
  };
  writeStored(`request:${key}`, JSON.stringify(request));
  writeStored(`draft:${key}`, 'Review with a new constraint');
  acknowledgeDraft(key, request);
  expect(draftReferences(key)).toEqual(references);
  expect(readStored(`draft:${key}`)).toBe('Review with a new constraint');
});

it('preserves unchanged text and references when the recipient changes during a send', async () => {
  const { addDraftReferences, draftReferences, referenceInputs } =
    await import('./conversationState');
  for (const nextRecipients of [['writer'], [], null]) {
    const key = `routing-ack:${JSON.stringify(nextRecipients)}`;
    const references = [
      { kind: 'message' as const, messageId: 'source', title: 'Writer' },
    ];
    addDraftReferences(key, references);
    const request = {
      requestId: 'sending',
      content: 'Review this',
      references: referenceInputs(references),
      recipientAgentIds: ['reviewer'],
    };
    writeStored(`request:${key}`, JSON.stringify(request));
    writeStored(`draft:${key}`, request.content);
    writeStored(`routing:${key}`, JSON.stringify(['reviewer']));
    writeStored(`recipients:${key}`, JSON.stringify(nextRecipients));
    writeStored(`handoff:${key}`, 'handoff');
    writeStored(`sent-handoff:${key}`, 'handoff');
    acknowledgeDraft(key, request);
    expect(readStored(`request:${key}`)).toBe('');
    expect(readStored(`draft:${key}`)).toBe(request.content);
    expect(draftReferences(key)).toEqual(references);
    expect(readStored(`handoff:${key}`)).toBe('handoff');
    expect(JSON.parse(readStored(`recipients:${key}`))).toEqual(nextRecipients);
  }
});
