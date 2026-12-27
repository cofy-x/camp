import { describe, expect, it } from 'vitest';
import {
  publicationAuthorLabel,
  versionChecksLabel,
  visibleVersionChecks,
} from './versionPresentation';

describe('shared version checks', () => {
  it.each([
    ['not_run', 'Checks not run'],
    ['not_configured', 'Checks not configured'],
  ])(
    'keeps %s available in details without repeating it in every row',
    (status, label) => {
      expect(visibleVersionChecks(status)).toBeNull();
      expect(versionChecksLabel(status)).toBe(label);
    },
  );

  it.each([
    ['passed', 'Checks passed'],
    ['failed', 'Checks: failed'],
    ['interrupted', 'Checks: interrupted'],
    ['future-status', 'Checks: future-status'],
    ['', 'Checks not reported'],
  ])(
    'keeps reported %s visible without treating it as not run',
    (status, label) => {
      expect(visibleVersionChecks(status)).toBe(label);
      expect(versionChecksLabel(status)).toBe(label);
    },
  );
});

describe('publication author attribution', () => {
  it('shows both the agent and requester for agent publications', () => {
    expect(
      publicationAuthorLabel({
        kind: 'agent',
        agentName: "Alice's Assistant",
        authorName: 'Alice',
      }),
    ).toBe("Alice's Assistant (requested by Alice)");
  });

  it('shows only the agent name when no requester name is recorded', () => {
    expect(
      publicationAuthorLabel({
        kind: 'agent',
        agentName: "Alice's Assistant",
        authorName: '',
      }),
    ).toBe("Alice's Assistant");
  });

  it('keeps human names for edits and falls back to Agent when empty', () => {
    expect(publicationAuthorLabel({ kind: 'edit', authorName: 'Alice' })).toBe(
      'Alice',
    );
    expect(publicationAuthorLabel({ kind: 'agent', authorName: '' })).toBe(
      'Agent',
    );
  });
});
