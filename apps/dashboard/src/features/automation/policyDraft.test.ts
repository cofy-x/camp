import { describe, expect, it } from 'vitest';
import {
  policyInput,
  policyPreview,
  policyProblem,
  policySettings,
  stockNoteSettings,
  reviewPolicy,
  type PolicyDraft,
} from './policyDraft';

const room = {
  members: new Map([['member', 'Alex']]),
  agents: new Map([
    ['one', 'Editor'],
    ['two', 'Reviewer'],
  ]),
};

it('previews a personal stock rule with no authority until enabled', () => {
  const draft = stockNoteSettings('member', 'one');
  const input = policyInput(draft);
  expect(input).toMatchObject({
    enabled: false,
    mode: 'auto',
    allowedActorIds: ['member'],
    participantAgentIds: ['one'],
    firstAgentId: 'one',
    dailyTasks: 1,
    roomPostPrefix: 'STOCK:',
    allowAnswers: false,
    allowComments: false,
    itemBudget: { maxTasks: 1, maxFollowUps: 0 },
  });
  expect(input.rules).toContain('restock.md');
  const agents = new Set(['one']);
  expect(policyProblem({ ...input, enabled: true }, agents)).toBeNull();
  expect(
    policyProblem(
      { ...input, enabled: true, roomPostPrefix: '星'.repeat(22) },
      agents,
    )?.field,
  ).toBe('roomPostPrefix');
  expect(
    policyProblem(
      { ...policyInput(stockNoteSettings('member')), enabled: true },
      agents,
    )?.field,
  ).toBe('participantAgentIds');
});

const base = {
  ...policySettings(),
  rules: 'Review this release.',
  actors: 'member',
  participantAgentIds: ['one', 'two'],
  firstAgentId: 'one',
};

describe('Automation policy revisions', () => {
  it('takes a tightened work budget and sender list when only the rule changed locally', () => {
    const draft = {
      revision: 1,
      base,
      values: { ...base, rules: 'Review the notes.' },
    };
    const saved = {
      ...base,
      actors: '',
      itemBudget: { ...base.itemBudget, maxActions: 1, maxFollowUps: 0 },
    };
    const result = reviewPolicy(draft, saved, room, {});
    expect(result.pending).toBe(0);
    expect(result.values).toEqual({ ...saved, rules: draft.values.rules });
    expect(result.changes.map(({ key, choice }) => [key, choice])).toEqual([
      ['rules', 'mine'],
      ['actors', 'saved'],
      ['itemBudget.maxActions', 'saved'],
      ['itemBudget.maxFollowUps', 'saved'],
    ]);
    const preview = policyPreview(draft, room);
    expect(preview).toContain('Allowed members: Alex');
    expect(preview).toContain('Follow-ups per work item: 8');
    expect(preview).not.toContain('GitHub');
  });

  it('does not synthesize Auto from Off and Observe or combine different participant grants', () => {
    const draft: PolicyDraft = {
      revision: 2,
      base,
      values: {
        ...base,
        mode: 'off-auto',
        participantAgentIds: ['one'],
        itemBudget: { ...base.itemBudget, maxModelRequests: 40 },
      },
    };
    const saved = {
      ...base,
      mode: 'observe' as const,
      participantAgentIds: ['two'],
      firstAgentId: 'two',
      itemBudget: { ...base.itemBudget, maxTasks: 2 },
    };
    const review = reviewPolicy(draft, saved, room, {});
    expect(review.pending).toBe(2);
    expect(review.values).toBeNull();
    const result = reviewPolicy(draft, saved, room, {
      mode: 'mine',
      participantAgentIds: 'saved',
    });
    expect(policyInput(result.values!)).toMatchObject({
      mode: 'auto',
      enabled: false,
      participantAgentIds: ['two'],
      firstAgentId: 'two',
      itemBudget: { ...saved.itemBudget, maxModelRequests: 40 },
    });
    expect(saved.itemBudget.maxModelRequests).toBe(96);
    const mixed = reviewPolicy(draft, saved, room, {
      mode: 'saved',
      participantAgentIds: 'mine',
    });
    expect(
      policyProblem(policyInput(mixed.values!), new Set(room.agents.keys())),
    ).toMatchObject({ field: 'firstAgentId' });
  });

  it('compares effective GitHub actors and trimmed rules, including permissions in the review', () => {
    const source = { ...base, actors: '1, 2', allowAnswers: true };
    const draft = {
      revision: 1,
      base: source,
      values: {
        ...source,
        actors: ' 2\n1,2 ',
        rules: '  ' + source.rules,
        allowAnswers: false,
      },
    };
    const saved = { ...source, actors: '1', allowComments: true };
    const result = reviewPolicy(draft, saved, { agents: room.agents }, {});
    expect(result.pending).toBe(0);
    expect(result.values).toEqual({ ...saved, allowAnswers: false });
    expect(result.changes.map(({ key }) => key)).toEqual([
      'actors',
      'allowAnswers',
      'allowComments',
    ]);
  });

  it('keeps the saved revision when both writers already made the same change', () => {
    const values = { ...base, dailyTasks: 3 };
    const result = reviewPolicy(
      { revision: 1, base, values },
      values,
      room,
      {},
    );
    expect(result.pending).toBe(0);
    expect(result.values).toBeNull();
  });
});
