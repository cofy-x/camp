import { randomUUID } from 'node:crypto';
import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { privateJSON, syncDirectory } from './verification-client.mjs';

export const limits = Object.freeze({
  assessments: 4,
  tasks: 2,
  roundsPerTask: 3,
  modelRequestsPerTask: 12,
  totalRounds: 6,
  totalModelRequests: 24,
  githubInputWrites: 4,
  githubComments: 8,
});
const stoppedTasks = new Set(['completed', 'cancelled', 'interrupted']);

export function isStoppedTask(status) {
  return stoppedTasks.has(status);
}

export class AutomationVerificationError extends Error {}

export function check(condition, message) {
  if (!condition) throw new AutomationVerificationError(message);
}

export function id(value) {
  check(
    typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/u.test(value),
    'Expected an opaque Camp identifier.',
  );
  return value;
}

// The permanently claimed directory and ledger are never deleted by the tool.
export class AcceptanceLedger {
  static async create(directory, identity) {
    await mkdir(directory, { mode: 0o700 });
    // Make the exclusive report-directory claim durable before it can reserve
    // any paid work; fsyncing only its contents does not persist its parent entry.
    await syncDirectory(path.dirname(directory));
    const ledger = new AcceptanceLedger(directory, {
      schema: 1,
      ...identity,
      startedAt: new Date().toISOString(),
      limits,
      consumed: { assessments: 0, tasks: 0, githubInputWrites: 0 },
      state: 'preparing',
      requests: [],
    });
    await privateJSON(ledger.filename, ledger.value);
    await syncDirectory(directory);
    return ledger;
  }
  constructor(directory, value) {
    this.directory = directory;
    this.filename = path.join(directory, 'ledger.json');
    this.value = value;
    this.blocked = false;
  }
  async save() {
    const temporary = `${this.filename}.next`;
    await privateJSON(temporary, this.value);
    await rename(temporary, this.filename);
    await syncDirectory(this.directory);
  }
  async execute(kind, details, operation, cost = {}) {
    check(
      !this.blocked,
      'An uncertain operation permanently closed this verification allowance.',
    );
    for (const [key, count] of Object.entries(cost)) {
      check(
        Object.hasOwn(this.value.consumed, key) &&
          Number.isSafeInteger(count) &&
          count >= 0 &&
          this.value.consumed[key] + count <= limits[key],
        'The fixed verification allowance is exhausted.',
      );
    }
    for (const [key, count] of Object.entries(cost))
      this.value.consumed[key] += count;
    const reservation = {
      sequence: this.value.requests.length + 1,
      kind,
      reservedAt: new Date().toISOString(),
      ...details,
      cost,
      state: 'reserved-outcome-unknown',
    };
    this.value.requests.push(reservation);
    try {
      // No network mutation can precede this fsynced reservation.
      await this.save();
      const result = await operation();
      reservation.state = 'confirmed';
      await this.save();
      return result;
    } catch {
      this.blocked = true;
      reservation.state = 'outcome-unknown';
      this.value.state = 'stopped';
      try {
        await this.save();
      } catch {
        /* Preserve the exclusive original claim. */
      }
      throw new AutomationVerificationError(
        `${kind} did not produce a durable confirmed outcome. The reservation is consumed and no request was retried.`,
      );
    }
  }
}

// One authority-removing write is allowed even after work admission closed.
// A lost reply is verified only by reads; success/catch share the same attempt.
export function createPolicyRevocation({
  api,
  ledger,
  roomId,
  sourceId,
  policySpec,
}) {
  let attempt;
  return () => (attempt ??= revoke());

  async function revoke() {
    ledger.blocked = true;
    const receipt = {
      policyDisabled: false,
      state: 'unknown',
      startedAt: new Date().toISOString(),
      writeAttempted: false,
      durable: false,
    };
    ledger.value.cleanup = receipt;
    const route = `/api/rooms/${roomId}/automation-policies`;
    let latest;

    async function persist() {
      receipt.finishedAt = new Date().toISOString();
      receipt.durable = true;
      try {
        await ledger.save();
      } catch {
        receipt.durable = false;
      }
      return receipt;
    }

    try {
      latest = (await api(route)).policies.find(
        (item) => item.sourceId === sourceId,
      );
    } catch {
      receipt.reason =
        'The temporary policy could not be read. No disable request was sent.';
      return persist();
    }
    receipt.policyId = latest?.id;
    if (!latest?.enabled) {
      receipt.policyDisabled = true;
      receipt.state = latest ? 'already-disabled' : 'no-policy';
      receipt.confirmedRevision = latest?.revision;
      receipt.confirmedBy = 'readback';
      return persist();
    }
    receipt.requestId = randomUUID();
    receipt.requestedRevision = latest.revision;
    const body = {
      ...policySpec,
      requestId: receipt.requestId,
      revision: latest.revision,
      enabled: false,
      mode: latest.mode,
    };
    const reservation = {
      sequence: ledger.value.requests.length + 1,
      kind: 'disable-test-policy',
      method: 'PUT',
      route: `${route}/${sourceId}`,
      requestId: receipt.requestId,
      body,
      reservedAt: new Date().toISOString(),
      cost: {},
      state: 'reserved-outcome-unknown',
    };
    ledger.value.requests.push(reservation);
    try {
      await ledger.save();
    } catch {
      receipt.reason =
        'The disable intent could not be reserved durably. No disable request was sent.';
      return persist();
    }
    receipt.writeAttempted = true;
    try {
      await api(reservation.route, 'PUT', body);
    } catch {
      receipt.responseUnknown = true;
    }
    try {
      const current = (await api(route)).policies.find(
        (item) => item.sourceId === sourceId,
      );
      if (!current || (current.id === latest.id && current.enabled === false)) {
        receipt.policyDisabled = true;
        receipt.state = 'disabled';
        receipt.confirmedRevision = current?.revision;
        receipt.confirmedBy = receipt.responseUnknown
          ? 'readback-after-unknown'
          : 'readback';
        reservation.state = 'confirmed-disabled';
      } else {
        receipt.reason =
          'The temporary policy is still enabled or changed. No second disable request was sent.';
        reservation.state = 'outcome-unknown';
      }
    } catch {
      receipt.reason =
        'The temporary policy disable could not be verified. No second disable request was sent.';
      reservation.state = 'outcome-unknown';
    }
    return persist();
  }
}

// Failure cleanup removes only this verifier's authority. Each cancellation has
// its own durable identity, including an unknown reply, and is never retried.
export async function cancelTestTasks({
  api,
  ledger,
  tasks,
  policyId,
  taskIds = [],
}) {
  const receipts = [];
  for (const task of tasks) {
    if (
      isStoppedTask(task.status) ||
      !(
        (policyId && task.automationPolicyId === policyId) ||
        taskIds.includes(task.id)
      )
    )
      continue;
    if (!task.workItemId) continue;
    const workPath = `/api/work-items/${id(task.workItemId)}`;
    const { item } = await api(workPath);
    if (item.activeTaskId !== task.id) continue;
    const route = workPath + '/actions/stop';
    const body = {
      requestId: randomUUID(),
      revision: item.revision,
    };
    const reservation = {
      sequence: ledger.value.requests.length + 1,
      kind: 'cancel-test-task',
      method: 'POST',
      route,
      requestId: body.requestId,
      body,
      reservedAt: new Date().toISOString(),
      cost: {},
      state: 'reserved-outcome-unknown',
    };
    ledger.value.requests.push(reservation);
    const receipt = {
      taskId: task.id,
      requestId: body.requestId,
      attempted: false,
      state: 'not-dispatched',
    };
    receipts.push(receipt);
    try {
      await ledger.save();
    } catch {
      break;
    }
    receipt.attempted = true;
    try {
      await api(route, 'POST', body);
      receipt.state = reservation.state = 'confirmed';
    } catch {
      receipt.state = reservation.state = 'outcome-unknown';
    }
    try {
      await ledger.save();
    } catch {
      break;
    }
  }
  return receipts;
}
