import { describe, expect, it } from 'vitest';
import type { Runner } from '../runners/api';
import type { Agent } from '../workspace/api';
import { reusableAgents, roomSetupOptions } from './roomSetupOptions';

const mine: Runner = {
  id: 'my-mac',
  name: 'My Mac',
  ownerUserId: 'me',
  enabled: true,
  revoked: false,
  online: true,
  runtime: 'native',
  lastSeenAt: '',
  capabilities: { ready: true },
};
const shared = {
  ...mine,
  id: 'team',
  ownerUserId: 'another',
  teamShared: true,
};
const assistant: Agent = {
  id: 'assistant',
  name: 'Assistant',
  handle: 'assistant',
  icon: 'agent',
  avatar: '',
  instructions: '',
  enabled: true,
  access: 'write',
  revision: 1,
  createdAt: '',
  updatedAt: '',
};
const ownAgent = { ...assistant, id: 'mine', ownerUserId: 'me' };
const room = { defaultAgentId: assistant.id };
const defaults = {
  personalRunnerId: mine.id,
  personalRevision: 1,
  teamRunnerId: '',
  teamRevision: 0,
};

describe('Room setup', () => {
  it('offers a private default for a new Agent without routing the built-in Assistant to it', () => {
    const options = roomSetupOptions(room, [assistant], [mine], defaults, 'me');
    expect(options.suggested.runner).toBeUndefined();
    expect(options.preferred).toBe(mine);
  });

  it('keeps Room and team fallbacks exclusive to team-owned Agents', () => {
    const options = roomSetupOptions(
      { ...room, runnerId: shared.id },
      [ownAgent, assistant],
      [mine, shared],
      { ...defaults, teamRunnerId: mine.id },
      'me',
    );
    expect(options.choices[0].runner).toBeUndefined();
    expect(options.suggested.runner).toBe(shared);
    expect(options.suggested.agent).toBe(assistant);
  });

  it('suggests a routed personal Agent even if the Room still defaults to another Agent', () => {
    const assigned = { ...ownAgent, preferredRunnerId: mine.id };
    const options = roomSetupOptions(
      room,
      [assistant, assigned],
      [mine, shared],
      { ...defaults, teamRunnerId: shared.id },
      'me',
    );
    expect(options.suggested.agent).toBe(assigned);
    expect(options.suggested.runner).toBe(mine);
  });

  it('does not substitute another online machine for an offline assignment or offer another owner’s private machine', () => {
    const assigned = { ...ownAgent, preferredRunnerId: mine.id };
    const options = roomSetupOptions(
      room,
      [assigned],
      [
        { ...mine, online: false },
        { ...mine, id: 'private', ownerUserId: 'another' },
        { ...mine, id: 'revoked', revoked: true },
        { ...mine, id: 'disabled', enabled: false },
        { ...mine, id: 'unavailable', capabilities: { ready: false } },
        shared,
      ],
      defaults,
      'me',
    );
    expect(options.suggested.online).toBe(false);
    expect(options.suggested.runner?.id).toBe(mine.id);
    expect(options.available).toEqual([shared]);
  });
});

it('offers only my enabled, routed, unjoined Agents and prefers the source Runner', () => {
  const onMine = { ...ownAgent, preferredRunnerId: mine.id };
  const onShared = { ...ownAgent, id: 'shared', preferredRunnerId: shared.id };
  const joined = { ...onMine, id: 'joined' };
  const options = reusableAgents(
    [
      onShared,
      onMine,
      joined,
      { ...onMine, id: 'disabled', enabled: false },
      { ...onMine, id: 'another', ownerUserId: 'other' },
      { ...onMine, id: 'offline', preferredRunnerId: 'offline' },
    ],
    [joined],
    [mine, shared],
    'me',
    mine,
  );
  expect(options).toEqual([
    { agent: onMine, runner: mine },
    { agent: onShared, runner: shared },
  ]);
});
