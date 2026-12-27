import { initialWorkBudget, workBudgetLimits } from '../workitems/workSettings';
import type { AutomationPolicy, PolicyValues } from './api';

// Off remembers the selected mode. Treat both as one choice so a merge cannot
// combine "enabled" from one writer with "auto" from the other.
export type PolicySettings = Omit<
  Required<PolicyValues>,
  'enabled' | 'mode' | 'allowedActorIds'
> & {
  mode: 'off-observe' | 'off-auto' | 'observe' | 'auto';
  actors: string;
};

export interface PolicyDraft {
  revision: number;
  base: PolicySettings;
  values: PolicySettings;
}

export function policySettings(policy?: AutomationPolicy): PolicySettings {
  return {
    mode: policy?.enabled
      ? policy.mode
      : policy?.mode === 'auto'
        ? 'off-auto'
        : 'off-observe',
    rules: policy?.rules ?? '',
    roomPostPrefix: policy?.roomPostPrefix ?? '',
    actors: policy?.allowedActorIds?.join('\n') ?? '',
    participantAgentIds: policy?.participantAgentIds ?? [],
    firstAgentId: policy?.firstAgentId ?? '',
    maxTurns: policy?.maxTurns ?? 6,
    maxModelRequests: policy?.maxModelRequests ?? 24,
    itemBudget: policy?.itemBudget ?? initialWorkBudget,
    dailyEvaluations: policy?.dailyEvaluations ?? 20,
    dailyTasks: policy?.dailyTasks ?? 5,
    allowAnswers: policy?.allowAnswers ?? false,
    allowComments: policy?.allowComments ?? false,
  };
}

export const stockNoteRules =
  'For a STOCK: request, calculate the shortage for each item (at least zero). Update restock.md in the Room with counts and a short restock list. Preserve other entries. Do not place orders or send messages. When the note is ready, propose completion.';

export function stockNoteSettings(owner: string, writer = ''): PolicySettings {
  return {
    ...policySettings(),
    mode: 'off-auto',
    roomPostPrefix: 'STOCK:',
    rules: stockNoteRules,
    actors: owner,
    participantAgentIds: writer ? [writer] : [],
    firstAgentId: writer,
    dailyEvaluations: 4,
    dailyTasks: 1,
    itemBudget: {
      maxTasks: 1,
      maxEvaluations: 4,
      maxModelRequests: 24,
      maxFollowUps: 0,
      maxActions: 1,
    },
  };
}

function actorIds(text: string) {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

export function policyInput({
  actors,
  mode,
  ...settings
}: PolicySettings): Required<PolicyValues> {
  return {
    ...settings,
    enabled: mode === 'auto' || mode === 'observe',
    mode: mode === 'auto' || mode === 'off-auto' ? 'auto' : 'observe',
    rules: settings.rules.trim(),
    roomPostPrefix: settings.roomPostPrefix?.trim() ?? '',
    allowedActorIds: actorIds(actors),
  };
}

export type PolicyNames = {
  agents: Map<string, string>;
  members?: Map<string, string>;
};

const modes = {
  'off-observe': 'Off (Observe selected)',
  'off-auto': 'Off (Auto selected)',
  observe: 'Observe',
  auto: 'Auto',
};

function policyFields(
  values: PolicySettings,
  { agents, members }: PolicyNames,
) {
  const agent = (id: string) => agents.get(id) ?? id;
  const ids = actorIds(values.actors);
  const fields = new Map<
    string,
    {
      label: string;
      text: string;
      identity: string;
      copyTo: (target: PolicySettings) => void;
    }
  >();

  function field<K extends Exclude<keyof PolicySettings, 'itemBudget'>>(
    key: K,
    label: string,
    text = String(values[key]),
    identity: unknown = values[key],
  ) {
    fields.set(key, {
      label,
      text: text || 'None',
      identity: JSON.stringify(identity),
      copyTo: (target) => {
        target[key] = values[key];
      },
    });
  }

  field('mode', 'Automation mode', modes[values.mode]);
  if (members)
    field(
      'roomPostPrefix',
      'Room post prefix',
      values.roomPostPrefix?.trim() ?? '',
      values.roomPostPrefix?.trim() ?? '',
    );
  field('rules', 'Rules', values.rules.trim(), values.rules.trim());
  field(
    'actors',
    members ? 'Allowed members' : 'Allowed GitHub actor IDs',
    ids.map((id) => members?.get(id) ?? id).join(', '),
    [...ids].sort(),
  );
  field(
    'participantAgentIds',
    'Participants',
    values.participantAgentIds.map(agent).join(', '),
  );
  field('firstAgentId', 'First Agent', agent(values.firstAgentId));
  field('maxTurns', 'Turns per task');
  field('maxModelRequests', 'Model requests per task');
  field('dailyEvaluations', 'Daily assessments');
  field('dailyTasks', 'Daily tasks');
  for (const { key, label } of workBudgetLimits) {
    const value = values.itemBudget[key];
    fields.set('itemBudget.' + key, {
      label: label + ' per work item',
      text: String(value),
      identity: String(value),
      copyTo: (target) => {
        target.itemBudget[key] = value;
      },
    });
  }
  if (!members) {
    field(
      'allowAnswers',
      'External answers',
      values.allowAnswers ? 'Allowed' : 'Disabled',
    );
    field(
      'allowComments',
      'GitHub comments',
      values.allowComments ? 'Allowed' : 'Disabled',
    );
  }
  return fields;
}

export function policyPreview(draft: PolicyDraft | null, names: PolicyNames) {
  if (!draft) return 'No private changes.';
  return Array.from(
    policyFields(draft.values, names).values(),
    ({ label, text }) => label + ': ' + text,
  ).join('\n\n');
}

export type PolicyChoice = 'mine' | 'saved';
export type PolicyChoices = Partial<Record<string, PolicyChoice>>;

export interface PolicyChange {
  key: string;
  label: string;
  original: string;
  mine: string;
  saved: string;
  conflict: boolean;
  choice?: PolicyChoice;
}

export function reviewPolicy(
  draft: PolicyDraft,
  saved: PolicySettings,
  names: PolicyNames,
  choices: PolicyChoices,
) {
  const original = policyFields(draft.base, names);
  const mine = policyFields(draft.values, names);
  const merged = { ...saved, itemBudget: { ...saved.itemBudget } };
  const changes: PolicyChange[] = [];
  let pending = 0;
  let dirty = false;
  for (const [key, current] of policyFields(saved, names)) {
    const base = original.get(key)!;
    const local = mine.get(key)!;
    const edited = local.identity !== base.identity;
    const updated = current.identity !== base.identity;
    if (!edited && !updated) continue;
    const different = local.identity !== current.identity;
    const conflict = edited && updated && different;
    const choice = conflict ? choices[key] : updated ? 'saved' : 'mine';
    if (!choice) pending++;
    if (choice === 'mine') {
      local.copyTo(merged);
      dirty = true;
    }
    changes.push({
      key,
      label: current.label,
      original: base.text,
      mine: local.text,
      saved: current.text,
      conflict,
      choice,
    });
  }
  return { changes, pending, values: dirty && pending === 0 ? merged : null };
}

export interface PolicyProblem {
  field:
    | Exclude<keyof PolicySettings, 'itemBudget'>
    | `itemBudget.${keyof PolicySettings['itemBudget']}`
    | 'unavailableAgent';
  message: string;
}

export function policyProblem(
  input: Required<PolicyValues>,
  availableAgents: ReadonlySet<string>,
): PolicyProblem | null {
  const { enabled, rules, participantAgentIds, allowedActorIds, firstAgentId } =
    input;
  if (
    new TextEncoder().encode(input.roomPostPrefix).byteLength > 64 ||
    /[\r\n]/.test(input.roomPostPrefix)
  )
    return {
      field: 'roomPostPrefix',
      message: 'Use one line and at most 64 UTF-8 bytes for the prefix.',
    };
  if (new TextEncoder().encode(rules).byteLength > 8192)
    return { field: 'rules', message: 'Keep rules within 8192 UTF-8 bytes.' };
  if (allowedActorIds.length > 128)
    return { field: 'actors', message: 'Choose at most 128 allowed senders.' };
  if (participantAgentIds.length > 8)
    return {
      field: 'participantAgentIds',
      message: 'Choose at most 8 participants.',
    };
  if (enabled) {
    if (!rules)
      return { field: 'rules', message: 'Enter rules to enable automation.' };
    if (!allowedActorIds.length)
      return {
        field: 'actors',
        message: participantAgentIds.length
          ? 'Select an allowed sender.'
          : 'Select an allowed sender and a participant.',
      };
    if (!participantAgentIds.length)
      return { field: 'participantAgentIds', message: 'Select a participant.' };
    if (participantAgentIds.some((id) => !availableAgents.has(id)))
      return {
        field: 'unavailableAgent',
        message: 'Remove unavailable participants to enable automation.',
      };
  }
  if (participantAgentIds.length && !participantAgentIds.includes(firstAgentId))
    return {
      field: 'firstAgentId',
      message: 'Choose the first Agent from the selected participants.',
    };

  const valid = (value: number, min: number, max: number) =>
    Number.isInteger(value) && value >= min && value <= max;
  if (!valid(input.maxTurns, 1, 24))
    return { field: 'maxTurns', message: 'Use 1–24 turns per task.' };
  if (!valid(input.maxModelRequests, 1, 96))
    return {
      field: 'maxModelRequests',
      message: 'Use 1–96 model requests per task.',
    };
  const min = enabled ? 1 : 0;
  if (!valid(input.dailyEvaluations, min, 1000))
    return {
      field: 'dailyEvaluations',
      message: `Use ${min}–1000 assessments per day.`,
    };
  if (!valid(input.dailyTasks, min, 100))
    return { field: 'dailyTasks', message: `Use ${min}–100 tasks per day.` };
  for (const { key, label, max } of workBudgetLimits) {
    const min = key === 'maxFollowUps' ? 0 : 1;
    if (!valid(input.itemBudget[key], min, max))
      return {
        field: `itemBudget.${key}`,
        message: `Use ${min}–${max} ${label.toLowerCase()} per work item.`,
      };
  }
  return null;
}
