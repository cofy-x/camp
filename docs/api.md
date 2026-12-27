# Camp API

Web/API share one origin; Vite proxies `/api` in development. Responses are JSON unless downloading bytes or streaming events. Errors are `{error,code}`; clients must check HTTP status before marking writes saved. When configuring a webhook or GitHub comment credential, invalid input returns HTTP 400 with a validation code. Private credential write failures return HTTP 500 with `internal_error`. IDs are opaque. File selectors use safe relative paths and retained exact commits, never Git expressions.

Route handlers in [httpapi](../apps/server/internal/httpapi) and machine handlers in [remoteruns/http.go](../apps/server/internal/remoteruns/http.go) define wire parsing; [storage types](../apps/server/internal/storage/room_types.go) and [runnerprotocol](../apps/server/internal/runnerprotocol/protocol.go) define models. This document owns externally meaningful permissions, replay and version semantics.

## Boundary and authentication

Browser API, SSE and downloads require a revocable `camp_session`, except health, auth/status, setup, login and invite acceptance. The HttpOnly, SameSite=Strict cookie is Secure for HTTPS. Unsafe requests require an exact allowed Origin. JSON routes accept one UTF-8 object with `Content-Type: application/json`; unknown fields and top-level null fail. Uploads use bounded multipart. Host validation also covers UI assets. Forwarded headers do not redefine trust; there is no wildcard CORS. `CAMP_PUBLIC_ORIGIN` declares the browser origin.

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/health` | Database/service liveness, not execution readiness |
| GET | `/api/auth/status` | `{setupRequired,user,team}` |
| POST | `/api/auth/setup` | `{token,username,name,password,teamName?}` → `{user}` and cookie |
| POST | `/api/auth/login` | `{username,password}` → `{user}` and cookie |
| POST | `/api/auth/accept-invite` | `{token,username,name,password}` → `{user}` and cookie |
| POST | `/api/auth/logout` | `{}`; revoke this session, leave work running |
| GET / PATCH | `/api/team` | Read metadata; admin PATCH `{name}` |
| GET | `/api/team/members` | `{members}` |
| PATCH | `/api/team/members/:id` | Admin `{enabled?,role?}`; preserve last enabled administrator |
| GET / POST | `/api/team/invites` | Admin list/create `{expiresInHours?}`; token returned once |
| DELETE | `/api/team/invites/:id` | Admin revoke |

Setup uses a private one-time file credential. Passwords use Argon2id; session and invitation secrets are stored hashed, never returned in metadata. Account disable revokes sessions/SSE and pending delegated work while preserving authorship. Authentication limits return 429 with Retry-After. All Rooms, tasks and shared files remain team-visible; ownership is management authority, not private Room access.

### Identity avatars

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/avatars` | Authenticated bundled catalog `{avatars:[{id,name,kind}]}`; kind is `member` or `agent` |
| GET | `/api/avatars/:id` | Authenticated, immutable SVG artwork for one catalog ID |
| PATCH | `/api/me/avatar` | Own profile only; `{avatar,expectedAvatar}` → `{user}` |

Users and Agents expose a persisted `avatar` catalog ID. Creation assigns a random least-used default of the appropriate kind. Explicit selections may repeat. Member changes compare `expectedAvatar`; a stale selection returns 409 `profile_conflict`, while a retry whose desired avatar is already current returns that profile. Authority, state and the team event commit together. Agent changes use the existing owner/admin check and Agent revision. Cross-kind and unknown IDs return 400 `invalid_avatar`; arbitrary image URLs and uploads are unsupported.

The append-only schema upgrade transactionally assigns missing avatars before serving, preserving identities, timestamps, Agent revisions and frozen execution records. Historical snapshots may lack the field. Avatars are presentation metadata; message author IDs/names and admitted execution inputs remain authoritative.

## Rooms, Agents and messages

| Method | Path | Contract |
| --- | --- | --- |
| GET / POST | `/api/rooms` | `{rooms}` or create `{name,description,requestId?}` → `{room}` with an empty working Resource |
| PATCH | `/api/rooms/:id` | Metadata, `resourceId` and joined `defaultAgentId`. Recoverable rename accepts `{name,requestId,expectedUpdatedAt}` → `{room}` |
| GET | `/api/room-requests/:requestId` | Original `{room}` receipt for the requesting member |
| GET / POST | `/api/agents` | `{agents}`; member creates owned identity |
| PATCH | `/api/agents/:id` | Owner/admin update including current `revision` |
| GET | `/api/agents/:id/rooms` | `{roomIds}` for the selected Agent's current memberships |
| GET | `/api/rooms/:id/members` | `{members}` |
| PUT | `/api/rooms/:id/members/:agentId` | `{}`; member may join enabled team Agent, owned Agent requires owner/admin |
| DELETE | `/api/rooms/:id/members/:agentId` | Owner/admin leave; cancel this membership's work |
| POST | `/api/rooms/:id/agents` | Create owned identity and membership atomically; no execution |
| GET | `/api/rooms/:id/messages?after=seq&threadRootId=...` | `{messages,through}`; at most 500 original messages |
| GET | `/api/rooms/:id/messages/:messageId` | `{message}` |
| POST | `/api/rooms/:id/messages` | Send input → `{message,runs,replayed}` |

The [Room creation command](../apps/server/internal/collaboration/service.go) creates the empty working Resource for requests with or without an ID. Omitting the ID creates the Room without a replay receipt. Room writes with a stable request ID commit their actor-scoped receipt in the same transaction. After an uncertain response, read that receipt or repeat the exact submitted request. An absent receipt returns `not_found`. Reusing an ID for different content or another Room operation returns `request_conflict`. A new rename compares `expectedUpdatedAt` against the Room's current `updatedAt` and returns `revision_conflict` if the Room has changed. Replaying a successful rename returns its original receipt, even after later Room changes.

```json
{
  "requestId": "stable-client-request-id",
  "content": "Please draft the proposal.",
  "threadRootId": "",
  "recipientAgentIds": ["writer-id"],
  "references": [
    {
      "kind": "file",
      "resourceId": "...",
      "commit": "exact-40-char-revision",
      "path": "brief.md"
    }
  ],
  "postOnly": false
}
```

Selected plus mentioned joined Agents produce at most one Run each, with at most 16 distinct recipients including mentions. With neither, a message is discussion. `postOnly:true` suppresses Agent mentions and cannot accompany explicit recipients. Human mentions notify people. Agent/system output is not an admission source. Joining never replays history. Bodies allow 8192 UTF-8 bytes, up to 16 recipient IDs and 8 references; limits live in [room types](../apps/server/internal/storage/room_types.go) and the [admission policy](../apps/server/internal/orchestration/policy.go).

Message references use `{kind:"message",messageId}` within the Room. File references can select any known team Resource revision; server resolves excerpts and identity. Admission freezes actual author, references, Agent, Resource identity, environment, model revision and budget atomically. The writable baseline is selected when an ordinary writer acquires its lease; it need not equal an older evidence version.

Message pages capture the Room's `through` message frontier before reading their rows and origin projections in one storage snapshot. A newer Room metadata read cannot certify an older cached message page as read. The existing ascending `after` sequence and Thread filtering remain unchanged. Message reads optionally include `workOrigin:{workItemId}` only when the message is the exact recorded origin of a task linked to that Work Item in the same Room. This read-only projection supports compact activity display without requiring task history to load; it neither changes original authorship/content nor classifies later user inputs as starts. Missing historical author names remain unknown. New human task origins snapshot the known requester's name when their recorded author ID matches.

Idempotency is user × Room × requestId. Identical canonical intent replays the original receipt before route/configuration changes; changed intent returns 409 `request_conflict`. Preserve the exact body/ID after an uncertain response. `runnerRevision` is required when a team Agent uses the saved Room route; see [routing](#runners-and-source-snapshots).

## Orchestration journal

GET `/api/rooms/:id/orchestration?after=seq&through=seq&limit=20` returns `{items,through,nextAfter,hasMore}` to any enabled team member. The endpoint is read-only and uses the same Room visibility as messages and tasks. Each item has a monotonic `seq`, a source `trigger`, a versioned `decision` and zero or more immutable `mandates`. [Orchestration types](../apps/server/internal/orchestration/model.go) own the wire fields. Original text remains at the referenced Message or task request; grant summaries omit instructions, model configuration and credentials.

Explicit commands include `trigger.request:{scope,id,hash}`, identifying the original actor-scoped receipt and canonical request hash. A Room receipt's scope is its Room ID; task scopes match their create/operation receipts. Automatic task starts instead record `actorKind:"system"`, `actorId:"automation"` and `trigger.automation:{policyId,policyRevision,evaluationId,sourceEventIds}` with no invented human request. Their decision version is `camp-event-v1`, and their Mandate names the authorizing member through `requestedByUserId`. Task work references include their admitted `revision`, and `trigger.inputRevision` identifies the committed input frontier when nonzero. Task Mandates include their shared `baseCommit`; ordinary Run baselines are selected later and are omitted. These fields are absent from older records when they were not captured; reads, upgrades and replays never backfill them from today's mutable work.

`after` is exclusive and defaults to zero. Omitting `through` captures the current Room journal frontier; carry it with `nextAfter` to finish a stable traversal while work continues. Pages contain at most 20 whole records and 64 KiB of encoded JSON including escaping. Limits of zero use the default. Invalid, duplicate or out-of-range numeric parameters return 400 `invalid_page`; a missing Room returns 404. Sequence gaps are valid because other Rooms share the journal sequence.

Room sends record `accept` or `ignore` (`discussion`/`post_only`). Task creation and continuation record `accept`; explicit inputs and answers record `context`; cancellation records `stop`. Mandates summarize grants on accepted Room requests and task start/continuation. They do not replace current permission checks. Task `maxRounds` and `maxModelRequests` are total approved ceilings at that command, not a remaining allowance; single-Run grants have one round and no separate task request ceiling.

The source event, decision, grant summary and work creation/input/operation commit atomically. Replays append nothing, and refused commands leave no admission record. Existing send/task response shapes and request hashes are unchanged. The journal covers commands accepted after its migration; historical decisions are not reconstructed. Agent/system output, handoffs and completion notifications cannot admit new work through this endpoint. See the [architecture mapping](architecture.md#event-admission-and-orchestration) for the implemented boundary.

## GitHub observation

Enabled team members can read Room sources and events, dismiss a pending event, or explicitly confirm it through the existing task-create API. Only current administrators can create, disable/re-enable or rotate a source. Setup is scoped to one Room and repository; source deletion and repository/Room retargeting are not offered. [GitHub observations](github.md) owns the operator workflow, supported event actions and private credential lifecycle.

| Method | Route | Body or result |
| --- | --- | --- |
| GET | `/api/rooms/:id/github-sources` | `{sources}` with safe configuration, revision and observed repository ID |
| GET | `/api/rooms/:id/github-sources/:source/verification` | Administrator verification snapshot with current source and rule revisions, latest signed receipt time, Runner access, bounded intake sample and owner-scoped delivery settings |
| POST | `/api/rooms/:id/github-sources` | `{requestId,repository,secret}` → `{source}` |
| PATCH | `/api/github-sources/:id` | `{requestId,revision,enabled?,secret?}` → `{source}` |
| GET | `/api/github-requests/:requestId` | Original safe configuration/dismissal receipt, scoped to the signed-in actor |
| GET | `/api/github-sources/:id/recovery?delivery=guid` | Administrator receipt lookup for up to 100 GUIDs, returning `{receipts}` with `deliveryId`, optional `eventId` and optional `preparedAt` |
| POST | `/api/github-sources/:id/recovery` | Administrator preparation `{revision,deliveryId}` → `{prepared}` |
| GET | `/api/rooms/:id/github-events?state=pending&after=0&through=seq&limit=20` | `{items,through,nextAfter,hasMore}`; no event bodies in list items |
| GET | `/api/github-events/:id` | `{event}` with original normalized body and current decision |
| GET | `/api/github-events/:id/payload` | Exact original JSON as an attachment |
| POST | `/api/github-events/:id/dismiss` | `{requestId,reason}` → `{event}`; one immutable decision |
| POST | `/api/hooks/github/:sourceId` | Signed GitHub JSON → `{eventId,status,duplicate}` after durable commit |

Source writes and dismissal require a stable actor-scoped request ID. Reusing it with changed intent returns `request_conflict`. Safe receipts omit credential text and opaque private references. Source settings use expected-revision CAS; pending decisions use the immutable event ID and one final decision. A decided event returns 409 `event_decided` for another confirmation/dismissal. Disabled sources return 409 `source_unavailable` at ingress and confirmation. Re-enabling does not replay old deliveries or start pending events.

Only one source per Room and case-insensitive repository address can be enabled. Disable it before creating or enabling a replacement; competing activation returns 409 `source_conflict`. Replacement preserves all earlier source IDs, pinned repository identities, originals, decisions and receipts. A Room retains at most 32 sources, including disabled sources.

Verification uses an indexed latest window of at most 20 current-revision signed originals. It reads the current saved rule, local Runner authorization and, for its owner, any matching personal project delivery grant. A historical sample retains its recorded frontier. This uncached read consumes no assessment allowance and performs no provider requests or writes.

Event `state` is `pending` (default), `all`, `accepted`, `dismissed` or `ignored`. Pagination uses exclusive `after`, a captured `through` frontier, at most 20 whole items and 64 KiB of encoded JSON including its newline. The event frontier is stable; human decision states are current. Detail bodies are independently bounded at 64 KiB before JSON encoding. Repository names are case-insensitive; the first valid delivery additionally pins the numeric repository identity.

The webhook endpoint is a separate route tree, with the same HTTPS/localhost transport rule and outer Host policy. It requires exactly one each of `X-Hub-Signature-256`, `X-GitHub-Delivery`, `X-GitHub-Event` and JSON Content-Type. Cookie, Origin and Authorization are refused. Signature verification covers exact body bytes before parsing. The source and verified private credential revision are rechecked transactionally. Invalid signatures return 401; invalid/oversized payloads return 400/413. A delivery GUID or fingerprint replay creates no new event, decision or work. Changed content under an existing GUID conflicts.

Recovery preparation uses the current enabled, identity-pinned source revision. Its stable key is the source and canonical delivery GUID. `prepared:true` means the intent was newly committed. An existing intent or receipt returns `prepared:false`. Camp stores the preparing actor and intent timestamp. The signed webhook remains the only way to record the original. A recorded intent makes its newly accepted original observation-only, including when a source credential has rotated. The operator owns any external redelivery. See [source recovery](github.md#reconcile-missed-deliveries).

Use `POST /api/rooms/:id/work-items` with `start:true` and `githubEventId` to accept a pending observation from an enabled source in this Room. The matching evidence key is `github:<eventId>`. The human goal stays separate from the untrusted original, which enters the session input log once. Confirmation, Work, inputs, first Run and receipt commit together. A failed start leaves the event pending.

## Feishu observation

The [Feishu source guide](feishu.md) owns setup and source behavior. Team reads require an enabled member; source configuration requires a current administrator. All configuration writes use actor-scoped stable request IDs and exact expected source revisions. Credentials are write-only and stay in private Server files.

| Method | Route | Body or result |
| --- | --- | --- |
| GET | `/api/rooms/:id/feishu-sources` | `{sources}` with safe settings |
| POST | `/api/rooms/:id/feishu-sources` | `{requestId,appId,tenantKey,chatId,verificationToken,encryptKey}` → `{source}` |
| PATCH | `/api/feishu-sources/:id` | `{requestId,revision,enabled?,verificationToken?,encryptKey?}` → `{source}`; rotate the token and key together |
| GET | `/api/feishu-requests/:id` | Original safe actor-scoped operation receipt |
| POST | `/api/feishu-requests/:id/cancel` | Returns the existing receipt or commits a cancellation rejecting a delayed write |
| GET | `/api/feishu-events/:id` | `{event}` with immutable normalized text and external identities |
| GET | `/api/feishu-events/:id/payload` | Exact encrypted original, downloaded as JSON |
| POST | `/api/hooks/feishu/:id` | Encrypted Feishu delivery or encrypted URL verification challenge; webhook authentication only |

A source is permanently scoped to `appId`, receiving `tenantKey` and `chatId`. Only one source for that scope can be enabled within a Room; up to 32 retained Feishu sources are supported. Identifiers use at most 96 ASCII letters, digits, underscores or hyphens. A new source or explicit replacement is required for a different scope. Secret pairs contain 16–256 bytes per value and never appear in safe source, event or request-receipt JSON.

Ordinary webhook requests require one JSON content type and one each of `X-Lark-Request-Timestamp`, `X-Lark-Request-Nonce` and `X-Lark-Signature`. Signatures compare SHA-256(timestamp + nonce + EncryptKey + exact body) in constant time. Encryption is AES-256-CBC with SHA-256(EncryptKey), a prefixed 16-byte IV and PKCS#7 padding. The decrypted v2 `header.token` must also match. An encrypted `url_verification` challenge authenticates its top-level token and can omit signature headers; no event or execution is created for a handshake. Cookie, Origin and Authorization headers are rejected. Public ingress requires HTTPS except loopback HTTP.

The raw encrypted body is bounded at 1 MiB; normalized text at 64 KiB. Human text `im.message.receive_v1` events can enter the existing automation policy path. Unsupported events and nonhuman/nontext messages are retained as ignored evidence. App, receiving tenant and message chat are checked against source scope inside the same transaction that records the immutable original, receipt, canonical event and any subscribed inputs. The current credential reference and enabled state are rechecked there. Event-ID conflicts reject changed content; re-encryption and an equivalent delivery with another event ID deduplicate.

Canonical Activity items add `feishu:{eventId,appId,tenantKey,chatId,messageId?,threadId?,actorOpenId?}`. Its `eventId` locates the Camp Feishu event and encrypted original. Legacy `externalEventId` stays reserved for GitHub observations. Feishu allowed actors use `senderTenantKey:openId`, preserving external sender identity independently of the receiving tenant and Camp members; policy sender fields allow up to 256 bytes, including the complete pair of 96-byte identifiers. Feishu source policies do not permit external answers or comments. This adapter sends no external messages.

## Event automation

The [event architecture](architecture.md#event-automation) owns durable intake, assessment and authority; [GitHub automation](github.md#automated-work-and-replies) owns setup and external reply recovery. Reads require an enabled member and start no model work. Policies and comment credentials require a current administrator. Subscription and delivery commands require the task requester or administrator. All writes require a stable actor-scoped `requestId`; changed reuse conflicts, and `/automation-requests/:requestId` returns the original safe receipt after an uncertain response.

| Method | Route | Body or result |
| --- | --- | --- |
| GET | `/api/rooms/:id/automation-policies` | `{policies}` with safe policy revisions and credential-configured status |
| PUT | `/api/rooms/:id/automation-policies/:source` | `{requestId,revision,enabled,mode,rules,roomPostPrefix?,allowedActorIds,participantAgentIds,firstAgentId,maxTurns,maxModelRequests,dailyEvaluations,dailyTasks,itemBudget?,allowAnswers,allowComments}` → `{policy}` |
| GET | `/api/rooms/:id/automation-events?direction=desc&sourceId=room&limit=20` | `{items,through,nextAfter,nextBefore,hasMore}`; recent Activity with bounded previews; ascending `after` traversal remains supported |
| GET | `/api/automation-evaluations/:id` | Safe frozen policy, event/task metadata, Work Item/memory context, assessment and model revision; bounded read-only previews |
| GET | `/api/automation-evaluations/:id/context/:kind?after=0&limit=10` | `{items,nextAfter,hasMore,total,contextLimited?}`; exact frozen `work-items` or `memories` |
| GET | `/api/automation-requests/:requestId` | `{kind,policy?,subscription?,delivery?}`, scoped to the authenticated actor |
| POST | `/api/automation-requests/:requestId/cancel` | Returns the original receipt if committed, otherwise a durable `cancelled` receipt that prevents a late write |
| GET | `/api/tasks/:id/subscriptions` | `{subscriptions}` |
| PUT | `/api/tasks/:id/subscriptions` | `{requestId,revision,sourceId,threadKey,enabled}` → `{subscription}` |
| GET | `/api/tasks/:id/deliveries?cursor=...&limit=20` | `{deliveries,nextCursor}`; descending bounded pages with complete frozen bodies and any external receipt |
| POST | `/api/automation-deliveries/:id/reconcile` | `{requestId,revision}` → `{delivery}`; requests read-only reconciliation |
| POST | `/api/automation-deliveries/:id/resend` | `{requestId,revision}` → `{delivery}`; explicitly permits another send |
| PUT | `/api/github-sources/:id/comment-credential` | `{requestId,revision,token,actorId}` → safe policy receipt; token is write-only |

The evaluation view returns whole frozen `workItems` and `memories` with `totalWorkItems`, `totalMemories`, `workItemsOmitted` and `memoriesOmitted`; its encoded response including the newline stays within 128 KiB. Context paging reads the original stored candidate arrays rather than current Work Items or memory heads. `after` is the count already read, starting at zero; carry `nextAfter` until `hasMore:false`. It may equal the frozen array length, and cannot exceed it. Pages contain at most ten whole snapshots and 128 KiB of encoded JSON including its newline. Unknown kinds, negative or duplicate indexes, and oversized limits return `invalid_page` (400). A single oversized retained record fails explicitly rather than being shortened. Work Item status, recent task/decision excerpts, Action status and memory revision/content remain exactly as frozen, including their explicit context-limit indicators. Source bodies stay at their owning event endpoint; credentials and execution configuration are excluded. These reads do not request a model or admit work.

Activity defaults to the original ascending sequence order when `direction` is omitted or `asc`: use exclusive `after` (default zero) and carry `through` plus `nextAfter`. For recent events, use `direction=desc`, omit `before` and `through` on the first request, then carry its `through` frontier and exclusive `nextBefore` as `before` to load older events. `before` must be positive and no greater than `through`; first-page omission includes the event at `through`. Descending reads reject `after`, ascending reads reject `before`, and the unused next cursor is `null`. Omitting `through` captures the current Room frontier; new arrivals are excluded from subsequent frozen pages. Refreshing or changing the source starts a new traversal. Optional `sourceId` filters matching rows before ordering/limiting: empty means all sources, `room` and `task` select built-in sources, and a retained GitHub source ID must belong to the Room. Disabled source history remains readable. Invalid or duplicate cursor, order or source parameters return `invalid_page` (400).

Activity pages contain at most 20 whole events and 64 KiB of encoded JSON including its newline. `status`, `reason` and recorded assessment fields remain current within the frozen event identity range. Optional `preview` summarizes visible Room/task messages or the original GitHub title in at most 320 UTF-8 bytes. `assessmentOutcome` is the recorded `execute`, `wait`, `request_judgment`, `complete`, `ignore` or `unavailable` outcome; `assessmentReason` is a summary of its reason in at most 512 bytes. Previews collapse whitespace and use `...` when shortened. They are read projections, never authority or replacements for the complete source/assessment; `content` stays empty in Activity items. Reading a suggested acceptance never changes an event's status or starts work.

An Activity item includes `relatedWorkItemId` when a committed assessment applied its decision to that Work item. It is returned with the bounded page for navigation. `workItemId` on the source event retains its meaning as an explicit intake target.

Canonical source intake and subsequent state writes atomically emit `automation.event.updated` with the canonical event identity and Room. Consumers refresh that event's reads without inferring source identity or status from Room, GitHub or execution notifications. The notification contains no original body or credentials; reads and identical intake replays emit no new event.

Automatic GitHub acceptance also commits `github.event.decided` for its original GitHub identity, keeping that source's list and detail projections current under the same decision as canonical Activity.

Policy `:source` is `room` or a GitHub source ID belonging to that Room. The initial expected revision is zero; subsequent writes compare the observed revision. `mode` is `observe` or `auto`. Enabled policies require nonempty rules, allowed actors, approved participants, a first Agent among those participants and positive daily limits. Rules are bounded at 8192 UTF-8 bytes, actor IDs at 128 entries and participants at 8 distinct Agents. GitHub actor IDs are immutable positive numeric IDs and never map to Camp membership. Task allowance defaults are 6 turns and 24 model requests, with maxima 24 and 96. Daily assessment/task limits are at most 1000/100 and reset at 00:00 UTC. An assessment slot is charged before model access; changing a policy does not refund it. These are request bounds, not billing caps.

For Room policies, optional `roomPostPrefix` is a single trimmed line of at most 64 UTF-8 bytes. A nonempty prefix admits only a matching case-sensitive top-level post for a new assessment. Other messages have reason `outside_trigger` if otherwise eligible. The filter leaves explicit runs, targeted Work facts and existing thread subscriptions unchanged. Each top-level Room post starts a conversation keyed by `<roomId>:<messageId>`. Replies use the root message ID. New subscriptions require a specific root in that Room.

Use `decisionsOnly=true` on the newest-first activity route with a `sourceId` to retain assessed events and events that need attention, including admission failures before a model call. For example, `direction=desc&sourceId=room&decisionsOnly=true&limit=1` reads the last such Room request. An unresolved admission failure is recorded on one applicable idle Work or a separate manual review Work with the source evidence. A blocked request creates no new Task.

Every policy edit freezes a new intake frontier. Earlier observations are never silently executed after enabling Auto. Each assessment freezes policy/model revisions, a bounded event batch and the related task frontier. Late events wait for a later batch. Completion revalidates current authority and produces at most one finite task. Observation and unavailable outcomes create no task; stale results require attention rather than a model replay. Human GitHub confirmation and automatic acceptance share the external event's one final decision.

Subscription inputs are context under the task's existing grant. They do not answer questions, increase allowances or resume ended work. A task can follow at most 32 conversations. Terminal tasks reject enabling a subscription. Room Threads must belong to the task's Room; GitHub Threads must be observed from a source in that Room. Task/input responses may add `automationPolicyId`, `automationPolicyRevision`, `automationScope`, `automationSourceEventId`, `messageId`, `sourceEventId`, `authorKind`, `externalActorId` and `partIndex`. Task `sourceEventId` retains the original GitHub observation ID; `automationSourceEventId` identifies its canonical event. Original message identity remains explicit; external originals have independent input IDs and an empty `authorUserId`. External answers retain `answerSourceEventId` and `answeredByExternalActorId`, with no forged Camp user attribution.

GitHub answers require an enabled Auto policy, `allowAnswers`, an allowed human actor, the exact current `/camp answer <questionId> <answer>` command and a matching followed Thread. They can only continue the current unanswered question within the remaining finite grant. Invalid, stale or ambiguous commands authorize no work.

Delivery pages retain complete bodies, default to at most 20 items and cap encoded responses at 320 KiB; their opaque cursor is bound to the task. Delivery states are `pending`, `sending`, `sent`, `unknown`, `reconcile`, `failed`, `blocked` and `withdrawn`. Stale questions and cancelled tasks withdraw queued sends without making another POST; `withdrawn:true` also stays set during any later read-only reconciliation. Withdrawal does not assert that an earlier uncertain send had no effect. Historical unknown attempts allow reconciliation but never another POST. Recovery commands compare delivery revision and operate only on recoverable states. `attempts` retains each frozen actor, dispatch revision/time when captured, and its `sending`, `sent`, `failed` or `unknown` outcome; dispatch records alone do not prove a POST succeeded. `receipts` retains deduplicated confirmed comment IDs, actors and canonical URLs. `receiptScanLimited:true` means the retained/scanned evidence may omit matching comments. Neither array exposes private credential references. A delivery allows at most 32 dispatch attempts and retains up to 32 confirmed receipts. Unknown sends are reconciled by exact marker/body and any recorded dispatch actor, without another POST; absence is still unknown. Explicit resend can create a duplicate and requires that consequence in the UI. Comment credentials use the policy revision and remain in private Server files; responses and operation receipts omit the token and opaque file reference.

## Work items

All enabled team members can read Room matters and their evidence. The owner or a current administrator can change a matter. Mutations require a stable actor-scoped `requestId`; operation bodies retain their expected `revision` after uncertain responses. Exact replay returns the original receipt before current state, route or model readiness checks. Changed request content conflicts; cancellation commits a tombstone only when the original operation has not committed.

| Method | Route | Body or result |
| --- | --- | --- |
| GET | `/api/work-items?scope=mine&view=active&roomId=...&q=...&cursor=...&limit=20` | Cross-Room current summaries `{items,nextCursor,hasMore}` |
| POST | `/api/rooms/:id/work-items` | Create a goal in the Room → `{item}` |
| GET | `/api/rooms/:id/work-item-defaults?policyId=...` | Advisory finite allowance, expiry and participants; starts no work |
| GET | `/api/rooms/:id/work-execution?completion=automatic&agentId=...` | Runner preflight for up to eight selected Agents. Returns `{}` or `{issue:{code,message}}` |
| POST | `/api/rooms/:id/project-settings` | Personal versioned defaults and optional explicit rule-delivery grant → `{kind,settings}`; starts no work |
| GET | `/api/project-setting-requests/:id` | Original actor-scoped settings receipt |
| POST | `/api/project-setting-requests/:id/cancel` | Original receipt or cancellation tombstone |
| GET | `/api/work-items/:id` | `{item}` with bounded detail previews |
| GET | `/api/work-items/:id/schedule-preview` | Owner preview of finite unattended starts. See [Scheduled execution](#scheduled-execution). |
| GET | `/api/work-items/:id/reminder-preview?repeat=daily&timeZone=Asia%2FShanghai&resumeAt=...` | `{dates}` with up to three eligible RFC3339 dates. Omit the schedule parameters to preview an existing series. |
| GET | `/api/work-items/:id?view=current` | `{item}` with current Work, pending reminder, closing decision and followed conversations |
| GET | `/api/work-items/:id/files?before=...` | Up to 20 files attached by people, newest first, with an optional cursor for earlier files |
| POST | `/api/work-items/:id/actions/attach_file` | `{requestId,revision,file:{resourceId,commit,path}}` → `{item}` |
| POST | `/api/work-items/:id/actions/:action` | Human action with expected revision and actor-scoped request ID → `{item}` |
| GET | `/api/work-item-requests/:id` | Original actor-scoped `{item}` receipt |
| POST | `/api/work-item-requests/:id/cancel` | `{cancelled}`; read the original receipt when false |
| GET | `/api/automation-events/:id` | `{event}` with complete canonical source text and original-source references |

[Work Item types](../apps/server/internal/orchestration/workitems.go) define the request and response fields. Creation requires `requestId` and `goal` (up to 8192 UTF-8 bytes). `completionMode` is `automatic` or `human`. Omission selects `human` even when criteria are present. The Dashboard explicitly selects a mode for new Work. Automatic mode freezes `completionCriteria` or the saved goal when criteria are empty. The Server checks publication, authority and external receipts before closing the matter. A proposed criterion in an assessment cannot grant automatic completion.

`dueAt` is an optional business date or timestamp. `expiresAt` is the authorization expiry. It defaults to 30 days and accepts a future RFC3339 instant within one year. The defaults read returns a proposal and creates no execution grant.

Work detail, list and Inbox decision rows share `currentDecision`. Its value is `null` or an object with `kind` (`question`, `judgment` or `completion`), `text` and `options`. A session question includes an opaque `id` only after the active turn releases execution and is waiting for a reply. Work can still have `status: "running"`. Echo that ID as `questionId` without parsing it. Input can invalidate it even at the same Work revision. On conflict, reload the current Work and let the owner review the saved reply. A receipt describes the original accepted revision.

Work detail and list items include `completionWait` while a current, accepted completion is pending. A value of `work_result` means the configured GitHub delivery still needs a published result. A value of `delivery` means external receipts are outstanding. The underlying `status` is `waiting`. The projection rechecks the owner, expiry, evidence and decisions on read. A later decision or new context can invalidate the acceptance before the receipts arrive. Mutation receipts keep the view at the accepted revision.

The defaults read includes optional personal `project` settings. A selected rule supplies the proposal first, followed by enabled project settings. Otherwise the Server recommends the caller's first enabled Agent with a preferred Runner, then the enabled Room default, then the first enabled member. The `execution` limits apply to one session. The cumulative `budget` can change independently. Admission caps the session's model requests at the unreserved balance.

Work creation may send `projectRevision` to freeze the displayed proposal; stale proposals conflict without losing the private goal. Defaults and settings receipts contain no credentials. Selected rule limits override advisory defaults. [Project settings types](../apps/server/internal/orchestration/project.go) own the versioned fields and separate rule grant.

Runner preflight takes one `completion` value (`automatic` or `human`) and one `agentId` per selected participant. It observes Room membership, effective Agent routes, current Runner grants and automatic completion support. Temporarily offline or busy authorized Runners can still receive queued work. The read creates no grant and performs no network or model call. The execution transaction rechecks the actual participants and current authority.

Creation accepts up to 20 distinct same-Room `evidenceIds`, an optional enabled Auto rule owned by the creator in this Room with both `policyId` and the current `policyRevision`, `sourceEventId` or `messageId`, explicit `follow`, and explicit `start` with participants/first Agent. Recording alone starts no work. Only a start may include a lower turn cap (`maxTurns`), `threadRootId`, frozen `references` or a pending `githubEventId`. The session ID is returned as `item.activeTaskId`. Source association, explicit conversation following, initial finite execution and the creation receipt commit together; a failure leaves no partial matter or task. Source identity and Room membership are rechecked inside the transaction. Exact replay returns the original receipt before later state checks.

Default cumulative ceilings are 12 assessments, 4 tasks, 96 model requests, 16 external dispatch attempts and 8 timer follow-ups. Maxima are 1000, 100, 9600, 1000 and 100 respectively; follow-ups alone may be zero. New source policies expose the same `itemBudget`; existing matters retain their own saved ceilings. Policy edits and daily resets do not refill matters. Work proposes 12 executing rounds and up to 96 requests for an explicit task, bounded by remaining matter allowance; a selected policy supplies its own smaller task limits. `usage.reservedModelRequests` includes spent requests and outstanding reservations. A final completed, cancelled or interrupted task releases only its unspent reservation once; its original grant and charged requests remain unchanged. The UI reports outstanding reservations separately from used requests. Ended tasks cannot resume or spend released capacity.

The route selects the action. Send `requestId`, the expected Work `revision` and the fields for that action. The receipt binds the action name and body together. An optional `comment` records the person's statement, and `reasonSource` distinguishes that statement from a generated description. Answers require `content`.

| Action | Purpose |
| --- | --- |
| `start`, `answer`, `answer_continue` | Start a bounded session, answer the visible question or record an answer and continue |
| `schedule` | Authorize the reviewed `schedule` payload on open Work |
| `pause_schedule`, `resume_schedule`, `end_schedule` | Hold, resume strictly future dates or remove the schedule. The current session keeps its existing grant. |
| `pause_reminder`, `resume_reminder`, `next_reminder`, `end_reminder` | Pause or resume future dates, acknowledge the due occurrence and schedule the next one, or leave the Work open without further reminders |
| `input`, `pause`, `resume` | Append instructions to the active session, hold future dispatch and publication, or release that hold |
| `wait`, `request_judgment`, `ignore` | Schedule a follow-up, ask a person a `question` or record that no action was taken |
| `attach`, `follow`, `unfollow`, `delegate` | Link evidence, manage a conversation subscription or change the delegated rule |
| `attach_file` | Attach a specific shared file version to this Work item |
| `authorize`, `completion` | Change the cumulative grant or the completion settings |
| `retry_delivery`, `repair_delivery` | Retry a delivery or grant a finite repair against the observed `deliveryRevision` |
| `complete`, `stop` | Confirm completion or revoke further execution |

For `attach_file`, the owner or an administrator picks an existing path at the current shared commit of the Work item's Room. Any contributor may have published it. Private drafts, originals and unpublished checkpoints are ineligible. If the Work revision or the Room commit changes, the Server returns `revision_conflict` (409). The first attachment of a given resource, commit and path records a decision and advances the Work revision. Attaching it again at the current revision leaves both unchanged. The operation creates no Task, approval or external delivery.

Current and detail reads and action receipts include up to 20 recent attachments in `manualFiles`, separate from the Agent's `result`. Each entry has `resourceId`, `commit`, `path`, `attachedByUserId`, `attachedByName` and `createdAt`. Pass `manualFilesBefore`, when present, as the exclusive `before` cursor to the files endpoint for the next page in the same format. Open the saved version with `GET /api/resources/:id/file?path=...&commit=...` even after a later publication or Work completion.

When a Work item has attachments, `start` and `answer_continue` require `baselineCommit` and `inputFiles`. Pass the observed shared Room commit and up to eight distinct attached triples of `resourceId`, `commit` and `path`. Send an empty list only when the owner explicitly chose Room files alone. A missing choice or changed baseline returns a conflict. Ineligible or unreadable selections fail before new execution. The execution receipt identifies the baseline and the exact read-only file references. A new session requires a new choice, including a revision of previous work.

`input` takes `content` of up to 8192 UTF-8 bytes. It appends to the active session's ordered input stream. It cannot answer a question or extend the grant. `pause` and `resume` toggle `dispatchPaused` on the current Work. A claimed turn can settle while paused. The next turn and publication must wait. Expiry and revocation remain effective. Resume restores eligibility within the original limits. An interrupted session still requires explicit recovery.

Creation optionally takes `relatedWorkId` from the same Room. This records a navigation link only. A new start can require `readOnly:true` to verify the sole participant still has read access at admission. The optional second opinion uses this guard, explicit versioned `references`, one turn and a separate cap of eight model requests. It grants no review approval or delivery.

`start` selects participants and the first Agent, creates a session and reserves its request allowance. Send `requestId`, Work `revision` and `content` with `answer`.

| Current decision | Effect |
| --- | --- |
| `question` | Include `questionId` from the current decision. The Server checks the active session and resumes within its remaining allowance. |
| `judgment` | Omit `questionId`. A reply records the owner's judgment. Choose `answer_continue` to also start a new session in the same transaction. |
| `completion` | Choose `complete` to confirm the result. A text reply leaves the goal unconfirmed. |

#### Scheduled execution

Send the current `revision` and the following fields as query parameters on `schedule-preview`. The owner must have open Work eligible for [scheduled AI work](workflow.md#scheduled-ai-work).

| Field | Meaning |
| --- | --- |
| `agentId` | One enabled Agent assigned to this Room and an authorized Runner |
| `resumeAt`, `timeZone` | Future RFC3339 instant and named time zone |
| `repeat` | `daily` or `weekly` at a local wall time, `hourly` or `interval` in elapsed time |
| `intervalMinutes` | 1–59 for `interval` only |
| `runs`, `requestsPerRun` | 1–100 starts and 1–96 model requests per start, subject to the remaining Work allowance |

The response contains those fields and `dates` (up to three UTC instants), `agentName`, `access`, `runnerId`, `runnerName`, `model`, `maxTurns` (3), `expiresAt` and `grant`. POST to `actions/schedule` with `requestId`, the same `revision`, and a nested `schedule` containing only the table fields and the returned `grant`. The fingerprint detects a changed preview. It conveys no permission by itself. Matching receipts are replayed before checking current readiness. Other schedule controls take the standard revision and request ID. The owner must authorize or resume the series.

List and detail responses include `schedule` while active. `started` counts admissions including queued sessions. `skipped` counts missed starts, including dates crossed while busy or paused once the session settles or the series resumes. `paused`, `lastDueAt` and `lastOutcome` describe progress. An empty `dates` means no pending start. The optional read-only `waitingForFiles` is true when a due writer is waiting behind a scheduled writer on the same Resource. The timer remains pending and its date may be in the past. No session or reservation exists for that date yet. Read the execution for current status and Activity for immutable decisions. A blocked schedule requires review. Stop and expiry prevent future admissions. The last successful settlement records a completion decision and clears the schedule.

For a waiting schedule, `storageHold` is an optional read-only location, either `server` or `runner`. It can change without a Work revision. Refresh active list and detail reads on `storage.updated` or `runner.updated`. A hold keeps the existing timer pending without creating a Task or reserving requests. Normal expiry, pause, stop, missed-start rules and live authorization checks still apply. An already admitted Run keeps its own budget and deadline.

#### Reminders and other changes

For manually tracked Work with no prior Task or policy, `wait` accepts a future `resumeAt` plus `repeat` (`daily` or `weekly`) and an IANA `timeZone`. The Server rechecks eligibility, expiry and the remaining follow-up budget at save time. Active series appear in `reminder:{repeat,timeZone,dueAt,condition,paused?}`. A single timer records one firing even across restarts. The next occurrence requires the owner's explicit `next_reminder` and skips elapsed dates. A missing local time skips the date. A repeated local hour schedules once. Pausing cancels the timer and preserves the schedule. Resuming skips missed dates. A new wait replaces the series. Stop, expiry or completion ends it. End the series before starting or delegating a session. These controls use the same revision and request receipts as other Work actions.

`wait` accepts a `waitCondition` or a future `resumeAt` strictly before authorization expiry, or both. `attach` associates a source without implicitly following it. `follow`/`unfollow` refer to an observed source conversation. `delegate` explicitly changes the binding using the current policy revision and records a new intake frontier; disabling delegation grants nothing. `authorize` changes cumulative ceilings covering all usage/reservations and optional future expiry, without starting work. Human `complete` records acceptance, while unresolved external actions still block completion. The accepted judgment is retained while receipts settle; arrival of all confirmed outcomes closes the matter without another human/model approval only if its evidence/decision frontiers and current owner remain valid. New context, intervening human decisions, stop or expiry prevent a stale receipt from closing it. Original request receipts keep their original waiting result. `completion` changes the explicit mode and criteria for future execution at the current revision, while preserving questions, results and allowance; active execution prevents this change. Its exact settings are recorded as immutable human evidence, and the action starts no task.

`stop` first records durable intent, retires pending waits/follow-ups and requests cancellation through the existing finite task lifecycle. The API projects `stopping` until cancellation settles, then `cancelled`. No new assessment, model request or external action is authorized during stopping. Historical SQL states and originals remain intact. Completed/cancelled matters cannot reopen. Invalid commands return `invalid_work_item` (400); stale revisions, finished matters and exhausted allowance return `revision_conflict`, `work_item_finished` or `work_budget_exhausted` (409).

The owner can send `actions/archive` or `actions/unarchive` with only `requestId` and `revision` for completed or cancelled Work. Outstanding delivery reconciliation prevents archiving. The operation records a decision and changes the revision. Archived items expose `archivedAt`. The terminal status, file versions, publication, usage and history stay intact. Restore starts no execution. Archive and restore use ordinary request receipts, including replay after a lost response.

The cross-Room list requires a currently enabled account. `scope=mine` (default) selects the current owner's matters; `scope=team` retains existing team-wide visibility, including matters owned by disabled accounts. `view=active` (default) selects unfinished matters including stopping; `done` selects completed or cancelled matters still in the ordinary list. `all` combines unfinished and unarchived finished matters. `archived` selects filed matters only. `needs_you` selects only the current owner's actionable human questions or attention: an unanswered matter question/attention without an active task, or an unanswered active task question or blocked/interrupted task with no active run. Ordinary open, waiting, queued and running work does not demand attention. Administrator access to another owner's matter does not make it `needsYou`.

`view=scheduled` selects Work with a current AI schedule, including waiting, running, paused and blocked series. It excludes manual reminders and ended schedules, even when the final session is still running. The filter applies before pagination and honors the same account, Room and goal filters as other views.

`view=followable` limits results to Work with an active session the caller may manage. Filtering runs before pagination. The conversation picker uses `scope=team` and the event's Room. Subscribing checks the selected session again on write and supplies context for that session alone.

Optional `roomId` and `q` filter before pagination. A missing Room returns 404. The trimmed query accepts up to 128 Unicode code points and matches a literal goal substring with ASCII case folding. The `done` and `archived` views order by latest update first, with sequence breaking ties. Other views sort `needsYou` first, then immutable sequence descending. The opaque cursor binds the actor, scope, view, query and Room and retains the first page's maximum sequence, excluding later creations. Carry `nextCursor` unchanged; an empty string and `hasMore:false` mark the end. Current status/permissions remain live, so refresh starts a new traversal after matters move between views or attention groups. Limits are 1–20 items (default 20) and 320 KiB of encoded JSON including the newline. Summaries include Room name, owner, goal, status/revision, due date, question, current/latest execution and exact saved result projections; `needsYou` uses the same predicate as filtering/ordering. History arrays, budgets and grants are omitted. No Room fanout is required. Unknown, duplicate or invalid parameters, noncanonical/cross-account/filter-mismatched cursors and oversized retained summaries fail with `invalid_page` (400). These reads create no Inbox entries, tasks, model requests or state transitions.

Detail previews contain at most 20 evidence/decision/task/timer/action records; `historyLimited:true` directs callers to complete history. `execution` presents the current or latest session and its revision. Read the pending prompt from `currentDecision`. `result` presents the latest saved task checkpoint or published Room version with summary, resource, commit and up to 20 file entries. File changes cover the session's starting tree through the accepted result. Changed declared paths lead. Declared files without a net change follow actual changes with status `saved`. A read-only report can therefore lead even if the Agent named a file. Queued executions may include the scheduler's latest `waitingReason`. When recovery is needed, `execution.checkpoint` can include a commit, acceptance time, last Run ID and status, and counts of recorded edit and shell calls. These counts do not prove that the tools completed. Deletions remain identified as changes. `filesLimited` directs readers to the exact-version Library. Execution and result projections select only their display facts from related Tasks and the exact saved Run; list/detail reads do not materialize frozen Agent instructions, execution output or file bodies. These read-only projections never enter the saved matter authorization or imply approval/delivery. Canonical events retain immutable facts while status fields reflect current processing. `workItemId` and `causationId` identify internal follow-up targets and their source fact, task, timer or Action receipt. Reading any of these endpoints starts no model work. Work Item task grants continue to use current Agent/Runner/Resource permissions, frozen task input frontiers and existing publication checks.

Work detail and list responses and the corresponding personal attention item may include `workRecovery:{kind,message,taskId?,sourceId?}`. Kinds are `review_rule`, `increase_allowance`, `daily_limit`, `renew_authorization`, `review_activity`, `review_execution` and `reminder`. The message describes the recorded interruption. Optional identities link to the exact ended session or saved rule source. Active task and unsettled GitHub delivery recovery retain their existing owners. For Work-owned recovery, expiry takes precedence until the owner renews. The prior interruption returns after renewal if it still needs action. The field directs the person to an existing command and cannot grant authority or settle work. New answers to a typed system recovery fail with `question_answered`; exact original request replays still return their immutable receipts. Finite authorization edits settle only the specific restored Work allowance or expiry. Restoring a rule does not replay a blocked follow-up.

A scheduled timer checks the current follow-up allowance when it becomes due. If its allowance has since been withdrawn, Work records the firing for history and requests attention without charging a follow-up. Restoring allowance clears that recovery. A new follow-up requires a new explicit wait.

## GitHub code delivery

Authenticated members can list their own connections with `GET /api/github-repositories` and save one with `POST /api/github-repositories`. Input is `{requestId, id?, revision?, repository, token?, enabled, ciWorkflow?, deploymentWorkflow?}`. Existing connections require their expected revision; repository replacement under another numeric identity is rejected. Blank token retains an existing private credential. Returned metadata contains numeric identities, workflow IDs, public/private visibility and defaults, never token text or private credential references. There are at most 32 connections per member. `GET /api/github-repository-requests/{id}` reads that member's immutable receipt; `POST /api/github-repository-requests/{id}/cancel` fences an unresolved request or returns its already committed connection. A cancelled ID rejects a late original write. Browser recovery retains operation IDs, never tokens.

Work creation optionally accepts `githubDelivery: {connectionId, connectionRevision, baseBranch, mode, tag?, prerelease?, waitForDeployment?}`. Modes are `pr`, `merge`, and `release`; release requires an exact tag. Automatic merging requires a configured pull-request CI workflow, and deployment waiting requires a configured push workflow. The Work must use automatic completion and direct personal authorization. The Server freezes its source baseline and delivery scope, reserves two/three/four visible effects against its existing action allowance, and activates the pipeline only after an accepted published result. Source patches are bounded to 128 files and 8 MiB; GitHub configuration changes are excluded.

Current Work reads include a bounded `githubDelivery` projection with stage/status, exact source/merge identities and confirmed destination links. Source selection is frozen as `gitignore-v1`: accepted project ignore rules exclude untracked output while destination-tracked files remain eligible. Original resource versions are preserved. They include no blob contents or complete receipt log. `POST /api/work-items/{id}/github-delivery/check` with `{revision}` makes only an uncertain receipt eligible for read-only reconciliation; it cannot resend the effect. A typed `POST /api/work-items/{id}/actions/retry_delivery` with the normal recoverable Work request fields and `deliveryRevision` explicitly resumes a known failed stage after repair. Source/context and both revisions must still match. A visible-effect retry consumes one additional action; its exact request replay consumes none. A typed `actions/repair_delivery` request with both revisions explicitly authorizes one finite repair of a known CI/review failure, within current scope, remaining cumulative allowance and the three-repair ceiling. It cannot repair uncertain effects or silently reauthorize changed source/permissions. `githubDelivery` includes bounded `failureCode`, `repairs` and current progress; full diagnostics and accepted source history stay in their durable owners. `GitHubDeliverySpec.maxRepairs` is zero for legacy callers; optional `versionLine` resolves an accepted root `package.json` version and cannot be combined with an exact input tag. Normal waiting makes no new model request. Confirmed final delivery and all other unsettled external actions gate Work completion; stopping preserves unconfirmed effects in personal attention.

Retry and repair return HTTP 409 with the specific recovery code and message when current delivery state prevents the action. This includes expired Work authorization, disconnected or changed repository scope, changed project, rule, source or Agent scope, and exhausted daily task allowance.

## Work item history

`timeline` is a recent-first display projection over the same immutable decisions, with task-result summaries from their saved task and delivery outcomes from their immutable receipt facts. Technical identities remain in the original records. It uses the same item- and kind-bound frozen cursor, 20-record and 320 KiB limits as raw history. Earlier pages exclude later arrivals; a new first-page read resumes current observations. The original decisions and evidence remain independently readable.

With `view=current`, the Dashboard reads the current execution, exact saved result, delivery state and recovery. `timers` holds at most one pending reminder. `decisions` holds at most one closing decision for a completed or cancelled item. `evidence`, `tasks` and `actions` are empty arrays in this view. Followed conversations remain in `watches`. The detail endpoint without a view retains its bounded previews.

GET `/api/work-items/:id/history/:kind?cursor=...&limit=20` reads `timeline` or retained `evidence`, `decisions`, `tasks`, `timers` or `actions`. It requires an enabled team member and returns `{items,cursor,nextCursor}`. `cursor` identifies the accepted page at its frozen frontier, including the first page; use it when navigating back. Items retain each kind's complete record shape; evidence contains the original source event ID, and source originals remain available through their owning event endpoint. Reads admit no work and make no model request.

The first page freezes its monotonically assigned record identity frontier. Carry its opaque `nextCursor` unchanged to load later records; an empty string marks the end. Cursors are bound to the exact Work Item and history kind. Later insertions are excluded until a fresh traversal, while task, timer and delivery status remains current. Pages return at most 20 whole records and 320 KiB of encoded JSON including its newline. A single oversized retained record fails explicitly rather than truncating it. Invalid, repeated or cross-item/kind cursor parameters return `invalid_page` (400).

## Room memory

Memory is Room-scoped, team-visible quoted evidence, never execution authority. Reads require a current enabled member. Creation records that member as author; supersession and retraction require the author or a current administrator. All writes carry actor-scoped stable request IDs. Exact replay returns the original response before later revision/provenance checks; changed reuse conflicts. Recovery reads expose only that actor's receipts, and cancellation either returns an already committed receipt or records a tombstone that rejects a late write.

| Method | Route | Body or result |
| --- | --- | --- |
| GET | `/api/rooms/:id/memories?q=...&limit=10` | `{memories}`; current active revisions only |
| POST | `/api/rooms/:id/memories` | `{requestId,revision:0,content,provenance}` → `{memory}` |
| GET | `/api/memories/:id?revision=...` | `{memory}`; omitted revision selects current; a positive revision selects exact history |
| PUT | `/api/memories/:id` | `{requestId,revision,content,provenance}` → `{memory}`; append a superseding revision |
| POST | `/api/memories/:id/retract` | `{requestId,revision}` → `{memory}`; append a terminal retraction |
| GET | `/api/memory-requests/:id` | `{kind,memory?}`; the original actor-scoped receipt |
| POST | `/api/memory-requests/:id/cancel` | `{}` → the existing receipt or `{kind:"cancelled"}` |

Content allows 8192 UTF-8 bytes. Provenance is exactly one of `{kind:"human_note"}`, `{kind:"message",messageId}`, `{kind:"source_event",sourceEventId}` or `{kind:"file",resourceId,commit,path}`. A note is explicitly human-authored. Messages/events and Resources must belong to the memory's Room; file commits are exact retained 40-character revisions, paths are safe relative files, and HTTP admission checks the saved file exists. Supersession preserves the original author and records the current editor separately. Revision mismatch or an attempted edit of retracted memory returns `revision_conflict` (409); retraction does not erase historical evidence or restart work.

Query `q` allows at most 512 UTF-8 bytes and matches a case-insensitive ASCII substring (other Unicode text matches exactly under SQLite's built-in `lower`). Empty query lists recent active revisions. Limit defaults to 10 and is at most 20; whole results stop before the encoded `{memories}` response plus newline exceeds 64 KiB. Query and revision parameters may occur only once. Retrieval makes no model request, and retracted/superseded revisions are excluded from search. Exact lookup can still read historical revisions, with `current:false` for a superseded revision. Frozen assessment/Run snapshots retain exact memory IDs, revisions, content and provenance even after later edits; their content cannot widen execution authority.

## Runs and events

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/workspace/status` | Execution availability and actionable reasons |
| GET | `/api/rooms/:id/runs` | `{runs}` |
| GET | `/api/rooms/:id/runs?view=timeline` | `{items,nextCursor}` bounded display metadata; `cursor?,limit?` |
| GET | `/api/runs/:id` | `{run}` with captured/published files and check evidence |
| GET | `/api/runs/:id?view=summary` | `{run}` with bounded display metadata and `workItemId` for a Work session |
| GET | `/api/runs/:id/reply` | `{message}` with the exact Agent reply, or null until recorded |
| GET | `/api/runs/:id/activity?limit=50` | `{items,through,hasOlder,hasNewer}` bounded display window; `before?,after?,through?` |
| GET | `/api/runs/:id/events?after=seq` | `{events}` persisted activity pages |
| GET | `/api/runs/:id/patch` | Immutable patch for captured changes |
| POST | `/api/runs/:id/cancel` | `{}`; requester/admin |
| GET | `/api/workspace/events?after=cursor` | SSE with persistent IDs; Last-Event-ID supports reconnect |

For `task.updated` on a linked collaboration, the notification includes its optional `workItemId` alongside the task's `entityId`. Use that identity to revalidate the associated Work projection. Read current state from its owning endpoint before deciding or taking action.

Discussion opens `GET /api/rooms/:id/messages?view=window&threadRootId=...`. With no position it reads the most recent 50 whole messages in ascending sequence order. Exclusive positive `before` or `after` seeks an earlier or later window; `around` seeks directly to a Message identity in that conversation. Choose at most one position. A Thread includes its original root separately, for at most 51 messages. Root messages with replies include `replyCount`, which counts replies across the whole thread even when the current window only shows part of it. Responses are `{messages,through,hasOlder,hasNewer}` and at most 512 KiB of encoded JSON including the newline. Byte bounds shorten surrounding history without truncating a message or dropping the target; a single oversized original fails explicitly. `through` is the Room frontier captured in the same read transaction before the rows, not a later metadata observation. An older window cannot acknowledge unseen newer messages. Opening the validated latest main conversation acknowledges through its captured frontier; history navigation, Thread reads and failed reads do not advance it. Omitted `view` retains the ascending `after` reader used by existing clients.

`GET /api/rooms/:id/runs?view=conversation&messageIds=id,...` returns `{items,tasks}` for at most 51 visible Message identities. It selects exact reply executions, executions originating from those messages, and the latest/active execution for their Thread links using indexed identities. It never traverses Room execution history. `tasks` contains only related Task identity, Room/origin, Work link and state. Run items use the display fields below and include the current waiting reason for queued Runs. The response is bounded to 2 MiB; file previews may be omitted with `filesLimited:true`, while identities and state remain intact. Full details remain independently accessible when metadata is pending or unavailable. Unknown, duplicate, malformed or excessive parameters fail with `invalid_page` (400); identities from other Rooms expose no activity.

Room execution timelines use `view=timeline` without loading full Run snapshots. Pages contain at most 20 complete summaries and 320 KiB of encoded JSON including the newline. Their Room-bound ascending `(createdAt,id)` cursor retains the initial creation frontier; later Runs require a refresh, while status and queue observations remain current. Invalid, duplicate or unknown timeline query parameters and cross-Room cursors return `invalid_page` (400). Summaries retain identity, thread/origin/Task links, Agent identity/access, Runner, state/timestamps, session mode/generation, errors, saved-result identity and check facts. `fileCount` is the complete changed-file count; `files` includes at most 20 exact path/status previews and `filesLimited` identifies additional entries. Output, check output, file bodies, instructions, references, memories, model configuration and grants remain in separately requested full details. Timeline reads use persisted Run state and reapply the page bound after adding current waiting reasons for queued Runs. They create no execution or state transition. Omitted `view` returns the full Room Run list in its original order. The Server reads full snapshots in one batch and adds a current waiting reason for each queued Run. Single-Run `view=summary` uses the same display fields, queue reasons and size bound. It accepts only the single `view=summary` query; invalid, duplicate or additional parameters return `invalid_page` (400). Omitted `view` on `/api/runs/:id` remains the complete original.

Single-Run activity is a separate display projection over indexed `model`, `tool_call`, `status`, `error` and `completion` events. It reads the latest 50 entries by default, in ascending sequence order; Room previews request six. `limit` is 1–50. Exclusive positive `before` or `after` selects one earlier or later window. Carry its nonnegative `through` frontier on subsequent pages to exclude later arrivals; omit it to return to current activity. The frontier is the maximum original event sequence captured in the same read transaction, including raw events omitted from this view. Unknown, duplicate, noncanonical, conflicting or out-of-range parameters fail with `invalid_page` (400). Summary names/details contain at most 80/160 Unicode characters, including an ellipsis when shortened, and the encoded response remains below 128 KiB. Entries contain only sequence, event type, bounded tool/state name, bounded command/path/error detail and timestamp. Original text, tool results and raw output remain unchanged behind the explicit event/diagnostic reader. These summaries report observed actions, never tool success or approval. The browser retains one selected window and fetches another only through explicit history navigation; fresh notifications update current activity without moving a frozen historical window. Reads require an enabled member and grant no execution or state transition.

Complete Run reads, including legacy list/readback and diagnostic export, compose output and its latest update time from the streaming projection. This is the same wire contract and the same bounded 256 KiB display tail, including its established truncation marker and UTF-8 behavior. Original Run events and Runner sequence/hash/body receipts retain their exact accepted bytes independently. A pure output append updates the bounded projection and emits `run.activity`; an actual state change emits `run.updated`. Neither read nor output ingestion grants execution, charges another model request or resolves an uncertain receipt. The storage migration retains existing output, frozen requests and pending command/receipt identities; it introduces no new protocol or transport.

`/api/runs/:id/reply` selects only the recorded Agent reply matching that Run and its Room; it never scans the conversation or materializes execution output. An existing Run without a reply returns `{message:null}`, and a missing Run returns 404. The returned Message preserves its original content, authorship, references and timestamps. Summary, reply and event reads require the same enabled team member access as full Run reads; they create no messages, approvals or execution.

Run states are `queued`, `preparing`, `running`, `checking`, `cancelling`, `succeeded`, `failed`, `cancelled`, `interrupted`. Workspace Agent availability reads only Run identity, Agent identity and indexed state from storage. Active executions take precedence over queued requests. Terminal persistence creates one completion Message; process exit alone is not acceptance. SSE consumers deduplicate IDs and refetch affected entities. Every actual Message insertion emits one `message.created` with its sequence update in the owning transaction, including execution completion, Task origins/inputs/notices, Work notices and review transitions; rolled-back writes and identical replays emit none. `run.activity` announces appended execution activity without changing Room activity/order; an actual execution state change still emits `run.updated`. Activity, exact output and replay receipts remain durably retained. Streams wake after a successful storage commit, drain available event pages immediately and use their 15-second heartbeat for repair reads; process-local wakeups are not the event source. Session revocation ends streams; browser/window closure does not end work. Message read positions differ from the event cursor.

## Library and publication

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/library` | `{resources,rooms}` with `immutable` and `source` metadata. Uploaded originals include `uploadRoomId` only when that Room appears in the same catalog. |
| GET | `/api/resources` | Working resources |
| POST | `/api/resources` | Admin Server-directory import `{name,path,environment?}` within operator allowlist |
| GET | `/api/resources/:id` | `{resource}` including configuration `revision` |
| PATCH | `/api/resources/:id` | Admin `{expectedRevision,name?,environment?}`; atomic configuration precondition |
| GET | `/api/resources/:id/files?commit=...` | `{files,commit}` |
| GET | `/api/resources/:id/file?commit=...&path=...` | Exact attachment bytes |
| GET | `/api/resources/:id/archive?commit=...` | ZIP of one explicitly selected retained revision |
| GET | `/api/resources/:id/history?before=seq` | `{publications}`, descending page |
| GET | `/api/resources/:id/publication-requests/:requestId` | `{publication}`, exact receipt for the current actor and Resource |
| GET | `/api/resources/:id/patch?from=...&to=...` | Diff between retained exact revisions |
| PUT | `/api/resources/:id/files` | `{requestId,expectedCommit,path,content}` |
| POST | `/api/resources/:id/restore` | `{requestId,expectedCommit,commit}` |
| POST | `/api/resources/:id/copy-file` | `{requestId,expectedCommit,path,sourceResourceId,sourceCommit,sourcePath}` |

Resource `revision` versions configuration (name/environment), independently of the files' `currentCommit`. Read it before PATCH and send `expectedRevision`; omission returns 428 `revision_required`, an invalid value returns 400, and a stale value returns 409 `resource_conflict`. Only the matching configuration update increments it and emits an event. Existing resources migrate to revision 1 without changing their files or settings. Read back the current Resource after an uncertain response rather than replaying a write blindly. Older browser clients must refresh to use the current settings editor.

Publication returns `{resource,publication}`. Human edits/restores share the durable Resource writer lease with ordinary Agent publication and require baseline CAS. 409 `resource_busy`/`revision_conflict` must preserve the private draft. Actor × Resource × request receipts prevent duplicate publication. Restore creates a new commit; copy preserves binary bytes; originals cannot become writable in place. The text editor accepts UTF-8 up to 1 MiB. File capture limits are defined by [resource ingestion](../apps/server/internal/resources/content.go): 10,000 files, 8 MiB/file and 128 MiB total, with credential-name/path/type rejection.

Receipt lookup is read-only and uses the current enabled actor, target Resource and original request ID. The returned commit and predecessor come from the recorded publication even after newer writes. An absent receipt returns 404. An explicit retry of the same body and ID either returns the saved result or attempts publication under current authority and the original baseline. A different body under the same successful request ID conflicts.

The Dashboard freezes submitted editor text in an actor-owned private document draft keyed `library-publication:<resourceId>:<requestId>` before attempting publication. These snapshots are omitted from editable draft listings. A successful publication clears its matching snapshot with a revision tombstone in the same transaction. Unconfirmed snapshots remain available to the actor for explicit recovery. The editable draft retains its separate revision and may contain later text.

Publications distinguish `edit`, `restore`, `agent`. Human checks are `not_run`; Agent success is `passed` only with complete matching configured check evidence, otherwise `not_configured`. Unconfirmed capture never claims retention. Git/SQLite remain authority; a LayerFS checkpoint is not a shared save.

Whole-resource ZIP downloads require exactly one explicit retained 40-character `commit`, including when downloading the current saved files. The endpoint uses the same enabled-member read access as individual files; it does not publish, approve or execute work. Entries retain the selected revision's relative paths, binary bytes and executable bits, without Git metadata, a source-directory prefix or personal editing drafts. The archive follows the resource file-count and byte bounds above, with a separate 256 MiB output bound for ZIP headers and compression overhead. Unsupported paths, links, credential names and names containing Windows drive/alternate-stream colons are rejected. The complete archive is constructed before download headers are sent; a failed export returns an ordinary API error rather than a successful partial download. The attachment filename includes the selected revision prefix.

An unconfigured environment is `{}`. Configured environments have `kind:"node"` or `kind:"command"`; missing/null `checks` means no configured checks. A null update clears configuration. [Profile validation](../apps/server/internal/projectenv/profile.go) owns accepted fields/commands. Configuration presence does not prove runtime readiness.

## File uploads

| Method | Path | Contract |
| --- | --- | --- |
| POST | `/api/rooms/:id/uploads` | Multipart `requestId` and one `file` → `{reference}` |
| GET | `/api/rooms/:id/uploads?before=...` | `{references,nextCursor}` originals |
| GET | `/api/rooms/:id/uploads/:requestId` | Actor-scoped `{reference}` receipt |

[Upload parsing](../apps/server/internal/httpapi/room_uploads.go) accepts exactly one unencoded requestId part (up to 128 bytes) and one file part with a safe raw basename. The file limit is the resource per-file bound above; extra multipart fields/parts fail. No archive extraction, host path or executable permissions are accepted. User × Room × upload ID binds filename and byte hash. Exact concurrent or lost-response retries converge; changed content conflicts. Upload and message request identities are separate, and uploading never starts Agent work or text preparation.

Original Git storage precedes the Resource/receipt/event transaction. A failed registration compensates only its unregistered candidate, never a possibly committed original. Reload checks receipts, not a claim that browser File bytes survived. Removing a draft reference does not delete the saved original; late uploads stay with their original Room/Thread. No original-deletion or general retention UI is provided.

Markdown files are rendered directly. Readable UTF-8 files can be viewed as source; other files remain immutable original attachments. File references contain the Resource, exact commit and path, without a separate parsed-artifact identity.

Originals mount read-only at `/references/<index>/<path>`. Agents read the selected bytes through ordinary file tools; the Server does not create extracted text, manifests or document-specific citation locations. Selecting an opaque attachment does not establish that an Agent has read its contents. The [synthetic Markdown example](../examples/documents/README.md) supplies readable sources.

## Reviews and delivery

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/reviews?roomId=...&resourceId=...&path=...&cursor=...&limit=20` | `{reviews,nextCursor}` with optional scope and paging |
| GET | `/api/rooms/:id/work-items/:workId/result-reviews?resourceId=...&commit=...` | `{canRequest,currentVersion,reviews}` for the exact published Work result |
| GET | `/api/reviews/:id?view=summary` | `{review,feedback?,replayed:false}`; current decision without audit history |
| GET | `/api/reviews/:id/events?through=...&cursor=...&limit=20` | `{events,through,cursor,nextCursor}`; complete immutable facts, newest first |
| GET | `/api/reviews/:id` | Complete `{review,events,replayed:false}` for released clients and explicit audit exports |
| POST | `/api/rooms/:id/reviews` | `{requestId,title,resourceId,path,commit,reviewerUserId}` |
| POST | `/api/reviews/:id/actions` | `{requestId,revision,action,comment?,commit?,reviewerUserId?}` |

List reads default to 20 reviews and accept limits of 1–20, with at most 320 KiB of encoded JSON including its newline. Room, Resource and optional file filters apply in storage before the indexed page is read; a file path requires its Resource. Current enabled-member authority, scope and display facts share one read transaction. Pages contain whole records ordered by immutable creation time descending, then ID descending; decisions update current state without moving older records. The opaque cursor identifies the next unread record and is bound to the actor and filters. An empty cursor starts at the latest records, and an empty `nextCursor` ends traversal. Invalid, duplicate, unknown or mismatched page parameters return `invalid_page` (400); unknown Room/Resource scopes return 404. The list reads no audit comments or document bytes and starts no work. Current detail and mutations use `view=summary`; optional audit history has a separate reader.

The Work result read uses one exact Resource and commit. It returns a map from result file path to `{id,status,revision,nextAction?}` for at most 20 visible, non-deleted files. A delivered review takes precedence for its exact version. Otherwise the newest non-cancelled review applies. `currentVersion` compares the result with the Resource head. `canRequest` also requires that this Resource is the Room's current working Resource. Optional `nextAction` is `review` for the assigned reviewer or `deliver` for the requester or an administrator when their action is available. A stale or unpublished Work result scope returns `revision_conflict` (409). Review writes continue to recheck current authority and version.

Mutations accept the optional `view=summary` query and return `{review,feedback?,replayed}` without materializing audit prefixes. `feedback` is the exact current-revision requested-changes event, present only for `changes_requested`. Omitting `view` retains `{review,events,replayed}` for released clients and explicit audit exports. The view is outside the body fingerprint: either representation recovers the same original request ID and frozen Review receipt, with legacy events limited in SQL to that receipt revision. Reads and receipt lookups recheck current enabled-member authority in one transaction. Unknown, duplicate or unsupported view parameters return `invalid_view` (400).

Audit pages default to 20 records and accept limits of 1–20, at most 128 KiB encoded including the newline. The indexed revision seek happens before paging. `through` optionally pins a retained Review revision; the UI uses the inspected decision revision. Omitted `through` starts at the current revision. The canonical opaque cursor binds account, Review, frozen revision and first unread revision. `cursor` also names the accepted first page, so Newer retains the range after later decisions. `nextCursor` is empty at the end. Whole comments, attributed actors and exact commits are never truncated or pruned. Oversized single facts, invalid/duplicate/unknown parameters and mismatched cursors return `invalid_page` (400). New decisions do not invalidate frozen pages; the existing current-review inspection establishes a new range. Collapsed history performs no read.

Creation pins an existing saved file in the Room's current working Resource at its current commit, with an enabled human reviewer and title up to 200 UTF-8 bytes. Original uploads need a working copy first. A system root Message creates the existing discussion Thread; all transitions append there without rewriting evidence or creating Runs.

| Action | Authority and precondition |
| --- | --- |
| `approve` / `request_changes` | Assigned enabled reviewer; changes require a comment |
| `resubmit` | Requester/admin with current `commit` |
| `reassign` | Requester/admin with enabled `reviewerUserId`; clear prior decision |
| `deliver` | Requester/admin; current submitted version is approved |
| `cancel` | Requester/admin; unfinished review |

Comments allow 8192 UTF-8 bytes. Status is `in_review`, `changes_requested`, `approved`, `delivered` or `cancelled`; the last two are terminal. Self-review is allowed and attributed. Administrators cannot impersonate an assigned reviewer. Any Resource revision change makes an unfinished review `outdated`, even when another file changed. Resubmit/review current bytes before approval/delivery. A delivered commit is permanent; later Room Resource changes cannot redirect it.

Stale `revision` returns 409 `revision_conflict`; invalid transitions return `review_conflict`/`review_finished`. Actor × Room × request ID scopes creation and actions. Identical replay returns the original receipt/events through its revision; refetch for latest state. Changed body conflicts. Review, attributed audit/Message, receipt, SSE event and targeted Inbox entries commit together. `review.updated` and `resource.updated` both require freshness refresh. Agent feedback and `camp_finish` have no approval or delivery authority.

## Personal state

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/bootstrap?clientId=...` | Personal preferences/layout and `workspaceEventCursor` |
| GET | `/api/desktop/overview` | `{runningCount,running,recentResults}` for Work owned by the signed-in member |
| PATCH / PUT | `/api/preferences` | Merge submitted personal appearance fields or replace the whole document. Both return the full saved preferences. |
| PUT | `/api/layout` | `{clientId,layout}` for signed-in person/browser |
| GET | `/api/me/drafts?kind=document` | Private draft metadata |
| GET / PUT / DELETE | `/api/me/drafts/:kind` | GET `?key=...`; PUT `{key,value,revision}`; DELETE `{key,revision}` |
| GET / PUT | `/api/me/room-reads` / `/api/me/room-reads/:roomId` | `{reads}` / `{seq}` using message sequence |
| GET | `/api/me/inbox/unread` | `{unread}` for all retained notices belonging to the signed-in member |
| GET | `/api/me/inbox?cursor=...&limit=40` | `{items,nextCursor,hasMore}` for mentions, results, tasks and reviews |
| POST | `/api/me/inbox/:id/read` | `{}` |

Bootstrap captures `workspaceEventCursor` before its initial snapshot reads. New browser views subscribe after that frontier and then read their current data, so changes committed during startup remain available without replaying all historical notifications. Reconnection of the existing SSE subscription uses its `Last-Event-ID` in preference to the original `after` query.

The desktop overview accepts no filters. It reads one snapshot across all Rooms and Work pages, including for administrators viewing their own Work. Both arrays hold up to six entries and use the first 160 characters of the goal as a title. Reading the overview leaves Inbox, Room reads and execution unchanged.

- `runningCount` counts all running Work items whose active Task is `queued`, `running` or `publishing`. `running` shows the most recent by Work or Task activity as `{id,roomId,roomName,goal,status,agentName?,updatedAt}`, where `id` identifies the Work and `status` describes its Task. For a held Work, `pausing` identifies an in-flight turn and `paused` identifies held dispatch or publication. These are progress counts, independent of Runner capacity. Tasks awaiting a person or recovery stay in Inbox.
- `recentResults` merges published Agent results and manual attachments by result time, including those on finished Work. Every entry has `{workItemId,roomId,roomName,goal,source,createdAt}`. Files (`source:"agent"` or `"attachment"`) add `{resourceId,commit,path}`. Changed declared paths precede other added or modified files. An unchanged declaration alone does not rank as a file result. Only the newest link to each exact file version appears. A text-only result (`source:"report"`) adds `summary`, the first 160 characters of the current published Work result summary. Open its Work item to read the full report. Private drafts, unpublished checkpoints, deleted files and raw execution output are excluded.

Appearance preferences belong to the signed-in account. PATCH accepts any subset of `wallpaper`, `iconSnap` and `controlStrip`. It merges the supplied values into current preferences in one transaction, so changes to different fields from separate tabs both persist. PUT continues to replace the full document for existing clients.

Activity reads newest first by creation time and identity. Omit the cursor for the newest page and carry `nextCursor` unchanged for earlier notices. Cursors bind the signed-in account, and every read rechecks current account authority. Pages return up to 40 entries and 320 KiB of JSON. Titles identify the linked work or review. Each notice previews its original message in `question` for `task_question` and in `summary` for other kinds. A historical question remains visible after the answer. Read Needs me for current decisions. Opening the recorded destination provides the full current source. The unread count reads the indexed unread rows without fetching notification details and includes notices on every page.

Advancing a Room read frontier or first reading an Inbox notice atomically emits `personal_read.updated` with the person's identity and no Room/content payload. Consumers apply it only to that person's read-position and Inbox queries; it never resolves attention responsibility. Repeated or older Room positions and repeated Inbox reads emit no new event, and repeated Inbox reads retain the first accepted timestamp.

Draft kinds are conversation/document/review. Responses wrap `{draft}`. An absent draft has null value/revision 0; saves require current revision. Deletion keeps a revision tombstone. Conflicts preserve local text; callers cannot select another user ID. Keys allow 1200 bytes; conversation/review JSON is bounded to 256 KiB, document JSON to 2 MiB and text to 1 MiB. See [personal storage](../apps/server/internal/storage/team_personal.go).

### Personal attention

GET `/api/attention?roomId=...&kind=all&cursor=...&limit=20` returns `{items,nextCursor,hasMore,total,counts:{judgment,review,exception}}`. It requires a currently enabled member. Optional `roomId` filters before paging; an unknown Room returns 404. `kind` is `all` (default), `judgment`, `review` or `exception`. Counts and total cover all current categories in the selected Room, or all Rooms when omitted, independently of category and page. Reads create no notices, grants, decisions, timers, model requests or state transitions.

Each item has a stable source-prefixed `id`, `source` (`work_item`, `review`, `task` or `delivery`), `kind`, `title`, `summary`, `status`, `reason`, numeric `priority`, Room identity/name, source creation/update timestamps and a canonical `target`. Targets use the existing Work or Workspace owner with `roomId` and the applicable `workItemId`, `reviewId` or `taskId`. Linked task questions/recovery appear once on their Work item; external delivery exceptions retain their separate delivery identity and target the existing finite task recovery view. The projection exposes no delivery body, credential, task grant or mutation operands. Titles/summaries are bounded to 512/2048 UTF-8 bytes; `textLimited:true` directs callers to the full source owner. A delivery without its own update timestamp retains its creation timestamp.

Personal responsibility follows the Work owner, independent task requester, assigned valid human reviewer, review requester or external delivery's task requester. Administrator capability does not assign another person's work. Current valid `in_review` versions belong to the reviewer. Outdated versions, unavailable reviewers before approval, requested changes and approved versions awaiting explicit delivery belong to the requester, under the review's existing recovery rules. A recorded current approval remains deliverable if its former reviewer is later disabled. Normal open/waiting/running work, offline automatic recovery and terminal historical Run failures are activity rather than invented unresolved incidents.

Inbox read positions are independent. Reading a notice cannot answer a question, decide or deliver a review, or settle an uncertain action. Rows leave only when their owner's actual business state no longer requires the person's action; a new question can reuse the same stable source identity. Known-unsent comment failures leave when their task is cancelled, parent is stopped or original question is answered/replaced, matching the sender's automatic withdrawal rules. Unresolved unknown attempts still require reconciliation. Confirmed receipts resolve withdrawn unknown deliveries, while pending read-only reconciliation does not demand another simultaneous command.

One SQL read snapshot computes the page and counts under current account authority. Order is exception, judgment, review, then immutable source creation descending and stable ID ascending. The opaque canonical cursor binds the actor, Room, category and last ordering key. Source states remain live; refreshing restarts traversal after responsibility or priority changes. Pages contain 1–20 whole records (default 20) and at most 320 KiB of encoded JSON including the newline. Invalid, unknown, duplicate or mismatched parameters/cursors return `invalid_page` (400). There is no aggregation-owned resolve or dismiss endpoint.

## Settings

Admin GET/PATCH `/api/settings/models` exposes safe fields, `apiKeyConfigured`, opaque revision and source/override metadata. PATCH accepts model/baseUrl/apiKey, clearApiKey, request limits and `reasoningEffort` (`""` for provider default, `off`, `low`, `high`, `max`); keys are write-only. External overrides are locked. Queued work retains its private revision, including reasoning; see [configuration](dsh.md#configuration-and-budgets). Admin GET `/api/settings/environments` and `/api/settings/storage` report execution policy, storage facts and the Server import allowlist. Environment file limits come from the [resource ingestion bounds](../apps/server/internal/resources/files.go).

The model PATCH rechecks the current administrator before saving a private revision. HTTP 500 with code `settings_audit_failed` means the private save succeeded and the Server could not confirm its team audit record. The error includes the confirmed write-only-safe view in `saved`. The Models form accepts that receipt against its editing baseline, discards only submitted edits and shows the audit warning. GET returns the current settings. Other save failures retain staged edits.

GET `/api/settings/readiness` refreshes model configuration, revision-specific prior provider observations, connected ready Runner reports and recorded native task success. The top-level `checkedAt` is the refresh time; component timestamps retain the actual observation/self-test time. An unavailable `execution` component provides `issue` as `runner_not_connected` or `runner_unavailable` for navigation to the appropriate recovery. A refresh performs no dependency probe, model request or admission pause. See [readiness reporting](architecture.md#readiness-reporting). Host Terminal, executable previews and retired VFS endpoints remain absent.

Admin POST `/api/settings/models/test` sends one bounded non-streaming Messages probe (at most 16 output tokens and 15 seconds, no redirects or retries) using the current private Server model configuration. It records and returns the safe revision-specific `connection` diagnostic without exposing credentials or raw upstream error bodies. Unconfigured keys return `model_unconfigured` (400).

Run responses (`GET /api/runs/{id}` and `?view=summary`) and Work item `usage` include optional `tokenUsage` / token counters (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheCreationTokens`) observed from provider Messages responses. Zero-value historical records omit those fields. Token accounting does not increment the Work item revision and is informational rather than a billing cap.

## Runners and source snapshots

Members list Runners and create their own enrollment credentials. Owner/admin controls personal machine changes, grants and source import. Team defaults and Room routes require an administrator. Metadata exposes no machine/model secrets; enrollment tokens are returned once, with revocable metadata retained. Creating, consuming or revoking an enrollment atomically emits `runner_enrollment.updated` with its identity, never its token or token hash.

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/runners` | `{runners}` with connection, runtime adapters, readiness, storage, slots and observed versions |
| GET / POST | `/api/runner-enrollments` | `{enrollments}`; POST `{name}` → `{enrollment,token}` |
| POST | `/api/runner-enrollments/:id/revoke` | `{}`; prevent enrollment/replay |
| PATCH | `/api/runners/:id` | `{name?,enabled?,revoke?,teamShared?}`; revocation permanent |
| GET | `/api/runners/:id/agents` | Exact grants; owner/admin |
| PUT / DELETE | `/api/runners/:id/agents/:agentId` | Grant/revoke; owner/admin |
| GET / PATCH | `/api/execution-defaults` | Read revisions; write `{scope,runnerId,revision}` |
| PUT | `/api/rooms/:id/runner` | `{runnerId,revision}` Room-route CAS |
| GET | `/api/runners/:id/sources` | Owner/admin aliases/revisions/availability; no host paths |
| POST | `/api/source-imports` | `{requestId,runnerId,sourceId,expectedSourceRevision,roomName}` → `{sourceImport}` |
| GET | `/api/source-imports` / `/api/source-imports/:id` | `{sourceImports}` / `{sourceImport}` |
| POST | `/api/source-imports/:id/cancel` | `{}`; can remain cancelling until cleanup |

Omitted Runner patch fields retain current transactional values. Disabling cancels queued/active work; renaming cannot re-enable or undo revocation. Agents expose `ownerUserId,preferredRunnerId`; Runners expose `ownerUserId,teamShared`. Empty owner denotes a legacy team object. Native first-task fields require execution provenance; fixture or unattributed historical success is not upgraded to native success by changing the Runner's current capabilities.

Personal Agent routing stays on its saved target. Team Agent order is explicit Agent target → Room target → team default, falling back only for absent configuration. Every new Room message Run requires a permitted target and freezes it at admission. If any addressed Agent lacks a permitted target, the whole send fails and its request ID remains available for retry. Offline and busy queues keep their frozen targets. A message's `runnerRevision` checks a saved Room route only when that route is used; replays return their original receipt before checking current routing, including historical Runs that have no Runner.

Permanent Runner revocation clears matching personal and team defaults in the same transaction and increments their revisions. The existing `runner.updated` event refreshes the machine and default reads. A read from an older database reports a revoked default as empty and retains its saved revision for replacement.

SourceImport has its own durable identity and revocation, not a Run or model call. Capture creates a central immutable initial commit and new working Room resource, not a second immutable-original Resource row. Later work uses copies and never writes back to the operator's directory. Server-directory admin import is a separate allowlisted API, not permission to browse arbitrary Runner paths.

The enrollment code is the only secret needed to connect a new local build. Follow [Runner setup](native-runner.md) on the machine that will run the work.

## Work execution sessions

The `tasks` resources expose Work-owned session metadata, history, context input and explicit recovery. Start through Work creation or the Work `start` action. Send session answers to `/api/work-items/:id/actions/answer` with `requestId`, Work `revision`, `questionId` from `currentDecision.id` and `content`. Stop through the Work `stop` action with its expected revision. Session and Run IDs support inspection. The private Runner lease never appears in public Run responses.

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/rooms/:id/tasks` | `{tasks}` |
| GET | `/api/tasks/:id` | `{task,recoveryRun}` with bounded metadata and the current recovery candidate, if any |
| GET | `/api/tasks/:id/inputs` | `{items,through,nextAfter,hasMore}`; `after?,through?,limit?` |
| GET | `/api/tasks/:id/runs` | `{items,nextCursor}`; `cursor?,limit?` |
| POST | `/api/tasks/:id/inputs` | `{requestId,content}` |
| POST | `/api/tasks/:id/continue` | `{requestId,revision,agentId?,content?,addTurns?,addModelRequests?,fromLatest?,fromRunId?,participantAgentIds?,refreshModelSettings?}` |

Task lists and mutations also accept `view=summary`, omitting `task.inputs` and full Run snapshots. Metadata includes `inputRevision` (highest committed input), `inputBytes` (original content bytes) and `coveredInputRevision` (prefix included in accepted successful rounds). Input pages contain whole originals with task-local `seq` and the original Message ID, author, content and timestamp. Omit `through` to capture the current input frontier; carry it on subsequent pages. `after` is exclusive and `through` inclusive. Pages are capped at 20 entries and 64 KiB of encoded JSON, including escaping; they never truncate an input. Run pages contain bounded display metadata, ordered by creation time and ID, with an opaque task-scoped keyset cursor. Both endpoints require the same enabled-member visibility as task detail. Invalid bounds/cursors return `invalid_page` (400).

Task reads and mutations always return metadata. The Dashboard reads originals and round summaries through separate pages. A single input is limited to 8192 bytes. Each round freezes an interval beginning after the last contiguous successful coverage. Additional inputs remain pending for the next authorized round. Pending mutations retain the same body and request ID after reload.

Operations return `{task}` and persist user/scope/request receipts. Identical replay precedes later revision/status checks; changed content conflicts. Presentation does not change the request hash. New receipts reference their original input frontier; legacy receipt bytes remain unchanged. Replay never appends inputs admitted after that receipt. Answers are first-valid-submission wins. The default manual session allows up to 12 turns and 96 model requests, subject to the remaining Work and policy limits. One explicit continuation can add at most 24 rounds and 96 requests. Waiting consumes neither. Effective per-Run limits remain in [model configuration](dsh.md#configuration-and-budgets).

States are `queued`, `running`, `waiting_for_person`, `needs_attention`, `publishing`, `completed`, `cancelling`, `cancelled`, `interrupted`. A supplied participant set on continuation explicitly refreshes Agent configurations/routes; ordinary continuation keeps the old grant. Each round freezes inputs/checkpoint. Intermediate Runs use `checksDeferred` and do not publish Room files. Final publication requires checks, cleanup, current authority and original shared-baseline CAS. Conflict retains the draft; `fromLatest` explicitly rebases work with the old draft as read-only evidence, without automatic merging. See [task lifecycle](architecture.md#work-execution-sessions).

`refreshModelSettings:true` explicitly selects the current trusted model configuration and per-Run limits for future rounds. Omission/false retains the original task configuration. The choice requires the normal requester/admin continuation authority, is part of its canonical receipt, and appends the existing finite continuation Mandate. It never rewrites earlier Runs, resets usage or increases cumulative ceilings; those require the existing explicit additional-allowance fields. Receipt replay precedes current-setting checks, including when today's connection is unavailable.

Summary task detail also returns optional `recoveryRun:{runId,commit,agentName,fileCount,reviewPath?}` for one retained failed/interrupted writer result with file changes at the current draft fence. A capture with the same file tree stays in execution history, and continuation can use the existing Task draft. In **Starting files**, the Dashboard defaults to the accepted Task draft and offers eligible saved work or latest Room files as explicit alternatives. Reviewing saved files opens the exact immutable version in Files and selects the first changed path still present in that version. A deletion-only capture omits `reviewPath`. Inspect the Run to review removals. The unfinished continuation form stays in Work. `fromRunId` selects the exact captured result and is mutually exclusive with `fromLatest`. Storage requires an idle task, requester/admin and current execution authority, matching Task/Room/Resource, current draft fence and input baseline, a valid retained result commit and a committed completion with confirmed cleanup. The Server verifies the immutable files before admission. Recovery changes only the unpublished task checkpoint/revision; shared baseline/files, prior draft evidence, old Run, input coverage and cumulative usage remain intact. Partial work has not passed final checks; normal checked completion and publication CAS still apply. Stale/unsafe choices return `invalid_task_recovery` (409). Accepted receipt replay precedes new candidate/file checks, preserving exact recovery across an uncertain response.

## Daemon protocol v3

Machine routes reject Cookie/Origin headers and obey Host policy. Non-loopback connections require TLS; the Runner verifies Server certificates and same-origin URLs. No arbitrary upstream address, port tunnel or cross-machine Store is exposed.

| Method | Path | Contract |
| --- | --- | --- |
| POST | `/api/daemon/enroll` | `{token,registrationId,credential,name,storageId}` → `{runnerId}` |
| GET | `/api/daemon/connect` | WSS bearer; hello/welcome with protocol and epoch |
| GET | `/api/daemon/operations/:id/task-input-capability` | Owning machine only; executing collaboration Attempt → private `{token,url,scope}` |
| GET | `/api/daemon/task-inputs/:id?after=S&limit=N` | Dedicated Attempt read bearer, not machine/browser auth; bounded original input page |
| GET | `/api/daemon/operations/:id/input?part=project\|references` | Exact authorized input digest/length |
| POST | `/api/daemon/operations/:id/finalizing` | `{}` → bounded upload authorization or terminal receipt |
| PUT | `/api/daemon/operations/:id/artifact` | Whole bounded tar with `X-Camp-SHA256` |
| POST | `/api/daemon/operations/:id/complete` | Restricted Result → `{disposition,runId?,status?,reason?}` |
| POST | `/api/daemon/model/:attempt/v1/messages` | Attempt capability in `x-api-key`; frozen Messages JSON/SSE |

Run results and source imports retain the accepted upload digest through Server relocation. A retry verifies the archive in the current Server's operation directory, preserves the original upload receipt, and can restore a missing transfer from the same verified bytes. Completion verifies the recorded digest and declared length before consuming the archive. Once committed, the Runner can recover its completion receipt after the transfer files have been removed.

The model proxy returns HTTP 403 with `error.code:task_budget_exhausted` only when the task's model request counter has reached its approved ceiling, after current execution authority checks. The denial sends no upstream request and charges no request. Revocation and other authorization failures retain their separate generic errors. Exhaustion is terminal for that request; only an explicit continuation can add an allowance. Task and Run execution errors remain recorded as received; the UI can show exhausted paused-task counters separately without reclassifying a historic failure.

Runner persists identity/credential before enrollment; identical registration replays after lost response, different content conflicts. Revocation prevents further machine access. Fixture execution is explicitly labelled and requires Server `--allow-fixture-runners`, while using the same journal/protocol lifecycle.

Runner capabilities optionally report actual execution `platform`, `workspace`, `sandbox` and `checkpoint` adapters. An unavailable/unopened backend reports no invented backend version. These observations confer no permission and do not establish historical task provenance.

A connection requires a version 3 hello and a runtime fingerprint. The Server rejects a mismatched version before issuing a connection epoch. Each accepted Runner supports frozen reasoning settings, finite task inputs and explicit Work completion decisions.

The Server freezes `runnerFingerprint` on every start command and verifies the binding during activation. An accepted command with a missing or mismatched fingerprint settles as interrupted before local execution.

A frozen collaboration command contains `task.inputs:{version:1,after,through}` and no history credential. Only the owning machine may retrieve the stable private credential while executing. Its read endpoint accepts only `after` (exclusive, nonnegative, at most the frozen `through`) and `limit` (1–20). Current authority, lease/deadline, task fence and executing phase are rechecked on every read; reads neither charge execution nor acknowledge inputs. Credential, identity, range, cancellation or revocation failures return no originals. No arbitrary Task ID, URL or origin is selectable by the model.

Input preparation reserves one worker before admitting another queued Run. A claimed Attempt freezes its conversation identity before heavy I/O, then activates its manifest/session/start command atomically after current permission, lease/deadline and fence checks. Preparing a file does not grant model authority. Cancelled unsent Attempts finish locally; a late builder result cannot install a command. Restart retains the same Attempt and frozen session for an eligible unsent rebuild, or replays the original committed command. Preparation does not renew the execution lease.

Frames are `hello`, `welcome`, `command`, `accepted`, `event`, `event_ack`, `heartbeat`, `grant`, `cancel`, `rejected`. Commands carry stable identities and deadlines. Execution needs durable acceptance and a grant. Renewal is independent of command hash, echoes its causal requestId and uses that request's monotonic send time. Old epochs cannot renew leases. Events are sequenced per operation and ACK only after commit. Reconnect reconciles original operations before new work.

Completion disposition is `accepted`, `committed` or `rejected`; upload acceptance is not publication. Completion identity/canonical manifest hash replays the original final receipt even after lease expiry. Changed content conflicts. Old Attempts, fences, expired authority, cancellation or invalid archives cannot publish. Model access is revoked before upload; corrupt final results seal the operation and release its slot. Uncertain cleanup suspends the Runner atomically with its receipt. Disabled machines can retrieve terminal receipts; revoked credentials cannot. These are idempotent state/publication guarantees, not exactly-once model calls or external effects.

Protocol v3 carries optional `ExecutionSpec.task` and `Result.intent`. One legal coordination decision must match its task, approved participants, call identity, paths and fence. Only an authorized parent freezes `task.workItemCompletionCriteria`; its `finish` intent requires `workItemCompletion:{criteriaMet,reason}`. Independent, legacy and human-confirmed tasks cannot attach this authority; handoff/question intents cannot carry completion judgments. A successful Run alone never completes a matter. The Server retains the final judgment with the task, accepts checks/cleanup/shared publication first, and applies completion under the current parent authority and receipt gate without starting another task. A persisted intent alone cannot restart a prompt. Checkpoint, confirmed cleanup, terminal receipt and successor commit before later dispatch.
