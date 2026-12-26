// The local Work scenario authorizes one Task and two assessments. The Run
// scenario permits two explicit submissions. Uncertain writes are never retried.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { binary, root, stop, waitFor } from '../../scripts/lib.mjs';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  client,
  identifier,
  isTerminalRun,
  normalizeOrigin,
  privateJSON,
  readAccess,
  requestCeilings,
  requireValue,
  runSummary,
  syncDirectory,
  validatePreflight,
  VerificationError,
} from './verification-client.mjs';

const usage =
  'Usage: node tests/live/verify-remote-real.mjs (--allow-one-real-work --local | --allow-two-real-runs (--local | ORIGIN ACCESS_JSON RUNNER_ID [REPORT_DIR]))';
const filePath = 'delivery.md';
const profile = {
  kind: 'command',
  checks: [
    {
      name: 'delivery',
      arguments: [
        'bash',
        '-c',
        "test -f delivery.md && test \"$(wc -l < delivery.md)\" -eq 3 && grep -qxF '# Camp Remote Acceptance' delivery.md && grep -Eq '^Revision: [12]$' delivery.md && grep -qxF 'Acceptance: remote DSH and LayerFS' delivery.md",
      ],
    },
  ],
};

function contents(revision) {
  return `# Camp Remote Acceptance\nRevision: ${revision}\nAcceptance: remote DSH and LayerFS\n`;
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Keep provider configuration in the Server. Setup, Runner and command
// processes only receive the host paths they need to find local tools.
async function localVerification(work) {
  const base = path.join(root, '.data', 'verification');
  await mkdir(base, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(path.join(base, 'native-'));
  const data = path.join(dir, 'server');
  const runner = path.join(dir, 'runner');
  const code = path.join(dir, 'connect-code');
  const access = path.join(dir, 'access.json');
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const addr = '127.0.0.1:' + probe.address().port;
  probe.close();
  await once(probe, 'close');
  const origin = 'http://' + addr;
  const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    LANG: 'C.UTF-8',
  };
  const children = [];

  function launch(args, settings = {}) {
    const child = spawn(binary, args, {
      cwd: dir,
      env: { ...env, ...settings },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    children.push(child);
    return child;
  }

  console.log('Local verification directory', dir);
  const close = async () => {
    for (const child of children.toReversed()) await stop(child);
  };
  const interrupt = () => void close().finally(() => process.exit(130));
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const server = launch(
      [
        'serve',
        '--addr',
        addr,
        '--data-dir',
        data,
        '--env-file',
        path.join(root, '.env'),
      ],
      {
        CAMP_DSH_MAX_TOKENS: String(requestCeilings.maxTokens),
        CAMP_DSH_MAX_STEPS: String(requestCeilings.maxSteps),
        CAMP_DSH_TIMEOUT_SECONDS: String(requestCeilings.timeoutSeconds),
      },
    );
    await waitFor(origin + '/api/health', server);
    const api = client(origin);
    const admin = {
      name: 'Native Test',
      username: 'native-owner',
      password: randomUUID(),
    };
    await privateJSON(access, { origin, admin });
    await api('/api/auth/setup', 'POST', {
      ...admin,
      teamName: 'Native acceptance',
      token: (
        await readFile(path.join(data, 'team-setup.token'), 'utf8')
      ).trim(),
    });
    const settings = await api('/api/settings/models');
    requireValue(
      settings.apiKeyConfigured,
      'Configure the Server in the private .env file before running live tests.',
    );
    const name = 'Local native';
    const enrollment = await api('/api/runner-enrollments', 'POST', { name });
    await writeFile(code, enrollment.token, { mode: 0o600, flag: 'wx' });
    const setup = launch([
      'runner',
      'setup',
      '--server',
      origin,
      '--data-dir',
      runner,
      '--name',
      name,
      '--code-file',
      code,
    ]);
    setup.stderr.pipe(process.stderr, { end: false });
    const [result] = await once(setup, 'close');
    requireValue(
      result === 0,
      'Native setup failed before submitting any tasks.',
    );
    const daemon = launch(['runner', 'run', '--data-dir', runner]);
    daemon.stderr.pipe(process.stderr, { end: false });
    const deadline = Date.now() + 90000;
    while (
      Date.now() < deadline &&
      daemon.exitCode === null &&
      daemon.signalCode === null
    ) {
      const { runners } = await api('/api/runners');
      const ready = runners.find(
        (r) => r.name === name && r.online && r.capabilities?.ready,
      );
      if (ready) return await verify(origin, access, ready.id, dir, work);
      await pause(500);
    }
    throw new VerificationError(
      'The local native Runner did not connect. No tasks were submitted.',
    );
  } finally {
    await close();
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

export async function main(args = process.argv.slice(2)) {
  const work = args[0] === '--allow-one-real-work';
  const runs = args[0] === '--allow-two-real-runs';
  if (args.length === 2 && args[1] === '--local' && (work || runs))
    return localVerification(work);
  requireValue(runs && args.length >= 4 && args.length <= 5, usage);
  return verify(args[1], args[2], args[3], args[4], false);
}

async function verify(server, accessPath, runner, output, work) {
  requireValue(
    process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    'TLS certificate verification must remain enabled.',
  );
  const origin = normalizeOrigin(server);
  const runnerId = identifier(runner);
  const access = await readAccess(path.resolve(accessPath), origin);
  const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
  const reportDir = path.resolve(
    output ??
      path.join(
        projectRoot,
        '.data',
        'verification',
        `remote-real-${digest(`${origin}\n${runnerId}`).slice(0, 16)}`,
      ),
  );
  await mkdir(reportDir, { recursive: true, mode: 0o700 });
  const ledgerFile = path.join(reportDir, 'ledger.json');
  const reportFile = path.join(reportDir, 'report.json');
  const ledger = {
    schema: 1,
    startedAt: new Date().toISOString(),
    origin,
    runnerId,
    ...(work ? { allowedTasks: 1, allowedAssessments: 2 } : { allowedRuns: 2 }),
    ceilings: requestCeilings,
    state: 'preflight',
    requests: [],
  };
  try {
    // This permanent exclusive claim is also the lock. Never delete/reuse it,
    // even when this process failed before learning whether a POST was accepted.
    await privateJSON(ledgerFile, ledger);
    await syncDirectory(reportDir);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new VerificationError(
        'This verification ledger already exists. No requests were sent. Inspect it and Camp; a new report directory requires a new explicit budget.',
      );
    throw error;
  }
  const report = {
    schema: 1,
    origin,
    runnerId,
    startedAt: ledger.startedAt,
    status: 'pending',
    runs: [],
    checks: [],
  };

  async function save() {
    for (const [filename, value] of [
      [ledgerFile, ledger],
      [reportFile, report],
    ]) {
      const temporary = `${filename}.next`;
      await privateJSON(temporary, value);
      await rename(temporary, filename);
      await syncDirectory(reportDir);
    }
  }

  const api = client(origin);

  async function preflight(expectedRevision) {
    const settings = await api('/api/settings/models');
    const { runners } = await api('/api/runners');
    const runner = runners.find((value) => value.id === runnerId);
    const budget = validatePreflight(settings, runner, expectedRevision);
    return { revision: settings.revision, budget };
  }

  async function exactFile(resourceId, commit, revision) {
    requireValue(
      typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit),
      'Expected an immutable Git commit.',
    );
    const value = await api(
      `/api/resources/${identifier(resourceId)}/file?${new URLSearchParams({ path: filePath, commit })}`,
      'GET',
      undefined,
      true,
    );
    requireValue(
      value === contents(revision),
      `Published revision ${revision} does not match the requested exact file.`,
    );
    return { commit, sha256: digest(value), revision };
  }

  try {
    const { user } = await api('/api/auth/login', 'POST', access);
    requireValue(
      user?.role === 'admin' && user.enabled === true,
      'An enabled administrator account is required.',
    );
    const actorId = identifier(user.id);
    const configuration = await preflight();
    ledger.configurationRevision = configuration.revision;
    report.budget = configuration.budget;
    await save();
    const tag = randomUUID().slice(0, 8);
    let { room } = await api('/api/rooms', 'POST', {
      name: `Remote provider acceptance ${tag}`,
      description: work
        ? 'One automated Work item, publication and human confirmation.'
        : 'Two explicitly budgeted native Runs, human review and immutable delivery.',
    });
    const roomId = identifier(room.id);
    const resourceId = identifier(room.resourceId);
    ledger.roomId = report.roomId = roomId;
    report.resourceId = resourceId;
    await save();
    ({ room } = await api(`/api/rooms/${roomId}/runner`, 'PUT', {
      runnerId,
      revision: room.runnerRevision,
    }));
    requireValue(
      Number.isSafeInteger(room.runnerRevision) && room.runnerId === runnerId,
      'Room routing was not saved.',
    );
    await api(`/api/resources/${resourceId}`, 'PATCH', {
      expectedRevision: (await api(`/api/resources/${resourceId}`)).resource
        .revision,
      environment: profile,
    });
    const { agent } = await api(`/api/rooms/${roomId}/agents`, 'POST', {
      name: 'Acceptance Writer',
      preferredRunnerId: runnerId,
      handle: `acceptance-${tag}`,
      icon: 'document',
      access: 'write',
      enabled: true,
      instructions:
        'Use actual tools to make only the requested file change in the isolated workspace. Read the resulting file to verify it. Keep final replies concise.',
    });
    const agentId = identifier(agent.id);
    ledger.agentId = report.agentId = agentId;
    ledger.state = 'ready';
    await save();

    if (work) {
      const roomAPI = `/api/rooms/${roomId}`;
      await api(`${roomAPI}/automation-policies/room`, 'PUT', {
        requestId: randomUUID(),
        revision: 0,
        enabled: true,
        mode: 'auto',
        rules:
          'Execute each new explicit delivery.md request once, preserving the requested exact file content in the goal. When the Task result reports successful publication, propose complete for the same Work. Do not start another Task.',
        allowedActorIds: [actorId],
        participantAgentIds: [agentId],
        firstAgentId: agentId,
        maxTurns: 1,
        maxModelRequests: 8,
        dailyEvaluations: 2,
        dailyTasks: 1,
        itemBudget: {
          maxEvaluations: 2,
          maxTasks: 1,
          maxModelRequests: 8,
          maxActions: 1,
          maxFollowUps: 0,
        },
      });
      const request = {
        route: `${roomAPI}/messages`,
        method: 'POST',
        body: {
          requestId: randomUUID(),
          runnerRevision: room.runnerRevision,
          content: `Please create delivery.md now with exactly the following three lines including the final newline, verify the contents and publish it.\n${contents(1)}`,
        },
        state: 'reserved-outcome-unknown',
      };
      ledger.requests.push(request);
      ledger.state = 'assessing';
      await save();
      const sent = await api(request.route, request.method, request.body);
      requireValue(!sent.runs?.length, 'Discussion bypassed the policy.');
      request.state = 'accepted';
      await save();
      const deadline =
        Date.now() + (configuration.budget.timeoutSeconds + 120) * 1000;
      let item;
      while (Date.now() < deadline) {
        const page = await api(
          `/api/work-items?scope=team&view=all&roomId=${roomId}`,
        );
        requireValue(page.items.length <= 1, 'A second Work item was created.');
        if (page.items.length) {
          const id = identifier(page.items[0].id);
          ({ item } = await api(`/api/work-items/${id}`));
          if (
            item.currentDecision ||
            ['completed', 'cancelled', 'needs_attention'].includes(item.status)
          )
            break;
        }
        await pause(1000);
      }
      requireValue(
        item?.completionMode === 'human' &&
          item.currentDecision?.kind === 'completion',
        'Work did not reach human confirmation.',
      );
      requireValue(
        item.tasks.length === 1 &&
          item.tasks[0].status === 'completed' &&
          item.result?.published &&
          item.result.taskId === item.tasks[0].id,
        'Expected a single published Task result.',
      );
      const usage = item.usage;
      requireValue(
        usage.tasks === 1 &&
          usage.evaluations === 2 &&
          usage.modelRequests > 0 &&
          usage.modelRequests <= 8 &&
          usage.reservedModelRequests === usage.modelRequests,
        'Work exceeded its grant or retained unused requests.',
      );
      report.work = {
        id: item.id,
        taskId: item.result.taskId,
        usage,
        file: await exactFile(resourceId, item.result.commit, 1),
      };
      const confirmation = {
        requestId: randomUUID(),
        revision: item.revision,
        comment: 'The published file matches the request.',
      };
      ledger.confirmation = confirmation;
      await save();
      const route = `/api/work-items/${item.id}/actions/complete`;
      const accepted = await api(route, 'POST', confirmation);
      const replay = await api(route, 'POST', confirmation);
      requireValue(
        accepted.item.status === 'completed' &&
          accepted.item.revision === replay.item.revision &&
          replay.item.usage.tasks === 1,
        'The confirmation receipt did not replay.',
      );
      report.status = ledger.state = 'passed';
      report.finishedAt = ledger.finishedAt = new Date().toISOString();
      report.checks.push(
        'delegated-intake',
        'one-finite-task',
        'published-file',
        'released-reservation',
        'human-confirmation-replay',
      );
      await save();
      console.log(
        'Passed one delegated Work item, Task publication and confirmation replay.',
      );
      return;
    }

    async function submit(content) {
      await preflight(configuration.revision);
      requireValue(
        ledger.requests.length < 2,
        'The two-run budget is exhausted.',
      );
      const request = {
        reservedAt: new Date().toISOString(),
        method: 'POST',
        route: `/api/rooms/${roomId}/messages`,
        body: {
          requestId: randomUUID(),
          runnerRevision: room.runnerRevision,
          threadRootId: '',
          recipientAgentIds: [agentId],
          content,
        },
        state: 'reserved-outcome-unknown',
      };
      ledger.requests.push(request);
      ledger.state = 'executing';
      // Both the full body and UUID reach stable storage before the network.
      await save();
      const result = await api(request.route, request.method, request.body);
      requireValue(
        result.runs?.length === 1 && result.runs[0].agentId === agentId,
        'Expected exactly one Run for the selected Agent. Inspect Camp; no prompt will be retried.',
      );
      let run = result.runs[0];
      const id = identifier(run.id);
      request.runId = id;
      request.state = 'accepted';
      await save();
      for (const [key, value] of Object.entries(configuration.budget)) {
        if (run[key] !== value) {
          request.state = 'cancellation-requested-budget-mismatch';
          await save();
          await api(`/api/runs/${id}/cancel`, 'POST', {});
          throw new VerificationError(
            'The admitted Run budget changed; cancellation requested and no further task will be sent.',
          );
        }
      }
      requireValue(
        run.runnerId === runnerId,
        'The admitted Run targeted a different Runner.',
      );
      // Includes bounded upload time. Polling is read-only; a timeout does not
      // cancel or resubmit an uncertain Run. Its ID remains in the ledger.
      const deadline =
        Date.now() + (configuration.budget.timeoutSeconds + 360) * 1000;
      while (!isTerminalRun(run.status) && Date.now() < deadline) {
        await pause(1000);
        ({ run } = await api(`/api/runs/${id}`));
      }
      request.state = isTerminalRun(run.status)
        ? 'terminal'
        : 'observation-timeout';
      request.run = runSummary(run);
      report.runs.push(request.run);
      await save();
      requireValue(
        run.status === 'succeeded' && run.published === true,
        'Run did not finish with a successful final publication. Inspect its Camp diagnostics; no prompt will be retried.',
      );
      requireValue(
        Array.isArray(run.checks) &&
          run.checks.length === 1 &&
          run.checks[0].name === 'delivery' &&
          run.checks[0].status === 'passed',
        'The configured delivery check did not pass.',
      );
      const { events } = await api(`/api/runs/${id}/events`);
      request.run.observedModelEvents = events.filter(
        (event) => event.type === 'model',
      ).length;
      report.checks.push(`run-${report.runs.length}-published-and-checked`);
      await save();
      console.log(
        `Run ${report.runs.length}/2 published and passed its configured check.`,
      );
      return run;
    }

    const first = await submit(
      `Create delivery.md with exactly these three lines and a final newline:\n${contents(1)}Use the actual file-writing or bash tool; do not merely describe the change. Read the file back. Do not modify other files.`,
    );
    report.firstFile = await exactFile(resourceId, first.resultCommit, 1);
    requireValue(
      first.sessionId,
      'The first native Run did not retain a session identity.',
    );
    let { review } = await api(`/api/rooms/${roomId}/reviews`, 'POST', {
      requestId: randomUUID(),
      title: 'Remote provider acceptance',
      resourceId,
      path: filePath,
      commit: first.resultCommit,
      reviewerUserId: actorId,
    });
    const reviewId = identifier(review.id);
    ledger.reviewId = report.reviewId = reviewId;
    await save();

    async function reviewAction(action, extra = {}) {
      ({ review } = await api(`/api/reviews/${reviewId}/actions`, 'POST', {
        requestId: randomUUID(),
        revision: review.revision,
        action,
        ...extra,
      }));
      await save();
    }

    await reviewAction('request_changes', {
      comment: 'Change only Revision: 1 to Revision: 2.',
    });
    // Use the original Room conversation, not the new review thread: native
    // conversation identity includes threadRootId.
    const second = await submit(
      'Apply the requested revision using an actual tool: change only the Revision: 1 line in delivery.md to Revision: 2. Preserve the other two lines and final newline. Read the resulting file to verify it. Do not modify other files.',
    );
    requireValue(
      second.sessionMode === 'resume' &&
        second.sessionId === first.sessionId &&
        second.sessionGeneration === first.sessionGeneration,
      'The second Run did not resume the same native session generation.',
    );
    requireValue(
      second.baselineCommit === first.resultCommit &&
        second.resultCommit !== first.resultCommit,
      'The second Run did not revise the first published version.',
    );
    report.secondFile = await exactFile(resourceId, second.resultCommit, 2);
    report.checks.push('native-session-resume');
    await reviewAction('resubmit', { commit: second.resultCommit });
    await reviewAction('approve');
    await reviewAction('deliver');
    requireValue(
      review.status === 'delivered' &&
        review.deliveredCommit === second.resultCommit,
      'Review did not deliver the exact revised commit.',
    );
    await exactFile(resourceId, first.resultCommit, 1);
    await exactFile(resourceId, review.deliveredCommit, 2);
    report.deliveredCommit = review.deliveredCommit;
    report.checks.push(
      'request-changes-resubmit-approve-deliver',
      'immutable-original-and-delivered-file',
    );
    report.status = ledger.state = 'passed';
    report.finishedAt = ledger.finishedAt = new Date().toISOString();
    await save();
    console.log(
      'Passed: two remote native Runs, session resume, human review and immutable delivery.',
    );
    console.log(`Private report and permanent ledger: ${reportDir}`);
  } catch (error) {
    report.status = ledger.state = 'stopped';
    report.finishedAt = ledger.finishedAt = new Date().toISOString();
    // Only our bounded, authored diagnostics enter the report. Upstream errors,
    // model output and file-system error messages may contain private values.
    report.reason =
      error instanceof VerificationError
        ? error.message
        : 'Verification stopped after an unexpected local error. Inspect the ledger and Camp; do not repeat the paid prompts.';
    try {
      await save();
    } catch {
      console.error(
        'Could not update the report. The exclusive ledger remains reserved; inspect Camp before further paid work.',
      );
    }
    throw new VerificationError(report.reason);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof VerificationError
        ? error.message
        : 'Verification could not start. Check the private input files and ledger; no automatic retry was performed.',
    );
    process.exitCode = 1;
  }
}
