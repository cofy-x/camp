import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Button, PixelIcon } from '@cofy-x/camp-platinum';
import { ComposerMentions, type MentionSuggestion } from './ComposerMentions';
import {
  ComposerRecipientPicker,
  ComposerRoutingBar,
} from './ComposerRecipientPicker';
import { RoomContacts } from './RoomContacts';
import type { Resource } from '../library/resource';
import type { Agent, Room } from './api';
import { workspaceApi } from './api';
import {
  subscribeStored,
  readStored,
  writeStored,
} from '../../shared/tabState';
import {
  acknowledgeDraft,
  draftReferences,
  referenceInputs,
  retryForIntent,
  unresolvedMentions,
  conversationKey,
  mentionedAgents,
  requestForDraft,
} from './conversationState';
import { References } from './References';
import { UploadAttachments, useDraftUploads } from './UploadAttachments';
import { uploadDrafts } from './uploadState';
import { useTeam } from '../../team/TeamContext';
import { useAccount } from '../../team/AuthContext';
import { useRead } from '../../shared/reads/useRead';
import { useConversationDraft } from './useConversationDraft';
import { APIError } from '../../shared/api/http';
import { roomPoliciesPath, type RoomPolicies } from '../automation/api';

function useStoredValue(storageKey: string) {
  const subscribe = useCallback(
    (listener: () => void) => subscribeStored(storageKey, listener),
    [storageKey],
  );
  return useSyncExternalStore(
    subscribe,
    () => readStored(storageKey),
    () => '',
  );
}

export function Composer({
  room,
  members,
  membersReady = true,
  threadId,
  onSent,
  available,
  resources,
  onSource,
}: {
  room: Room;
  members: Agent[];
  membersReady?: boolean;
  threadId: string;
  onSent: () => void;
  available: boolean | undefined;
  resources: Resource[];
  onSource: (messageId: string) => void;
}) {
  const key = conversationKey(room.id, threadId);
  const team = useTeam();
  const { user } = useAccount();
  const policiesRead = useRead<RoomPolicies>(roomPoliciesPath(room.id));
  const automationMode =
    policiesRead.data?.policies.find(
      (policy) => policy.sourceId === 'room' && policy.enabled,
    )?.mode ?? null;
  const privateDraft = useConversationDraft(
    key,
    `${room.id}:${threadId || 'room'}`,
  );
  const content = useStoredValue(`draft:${key}`);
  const savedRecipients = useStoredValue(`recipients:${key}`);
  const recipients = useMemo(() => {
    try {
      return JSON.parse(savedRecipients) as string[] | null;
    } catch {
      return null;
    }
  }, [savedRecipients]);
  const savedReferences = useStoredValue(`references:${key}`);
  const references = useMemo(
    () => (savedReferences ? draftReferences(key) : []),
    [savedReferences, key],
  );
  const referenceNote = useStoredValue(`reference-note:${key}`);
  const uploads = useDraftUploads(key);
  const attachmentCount = references.length + uploads.length;
  const uploadFailed = uploads.some((entry) => entry.state === 'error');
  const attachmentState = uploadFailed
    ? 'Needs attention'
    : uploads.some((entry) => entry.state === 'checking')
      ? 'Checking…'
      : uploads.length
        ? 'Uploading…'
        : 'Ready';
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const handoff = useStoredValue(`handoff:${key}`);
  const needsRecipient = Boolean(handoff && recipients === null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | APIError>('');
  const [picking, setPicking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const recipientPickerId = useId();
  const recipientTrigger = useRef<HTMLButtonElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const [mention, setMention] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const mentionListId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const context = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picking && context.current) context.current.scrollTop = 0;
  }, [picking]);
  const mentionMembers = useMemo<MentionSuggestion[]>(
    () => [
      ...members
        .filter((member) => member.enabled)
        .map((member) => ({
          id: member.id,
          name: member.name,
          handle: member.handle,
          kind: 'agent' as const,
          avatar: member.avatar,
        })),
      ...team.members
        .filter((member) => member.enabled)
        .map((member) => ({
          id: member.id,
          name: member.name,
          handle: member.username,
          kind: 'person' as const,
          avatar: member.avatar,
        })),
    ],
    [members, team.members],
  );
  const suggestions = useMemo(
    () =>
      mention
        ? mentionMembers.filter((member) =>
            member.handle.toLowerCase().startsWith(mention.query.toLowerCase()),
          )
        : [],
    [mention, mentionMembers],
  );
  const activeMention = suggestions[suggestionIndex]?.id;
  const mentioned = useMemo(
    () => mentionedAgents(content, members),
    [content, members],
  );
  const effective =
    recipients === null
      ? mentioned
      : recipients.length
        ? [...new Set([...recipients, ...mentioned])]
        : [];
  const postOnly = recipients?.length === 0;
  const hasAgentWork = effective.length > 0;

  function change(value: string) {
    writeStored(`draft:${key}`, value);
  }

  function choose(value: string[] | null) {
    writeStored(`recipients:${key}`, JSON.stringify(value));
  }

  function address(value: string[] | null) {
    choose(value);
    setPicking(false);
    setMention(null);
    input.current?.focus({ preventScroll: true });
  }

  function attach(files: File[]) {
    if (pending || !files.length) return;
    try {
      uploadDrafts.add(key, room.id, files);
      setError('');
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not attach these files.',
      );
    }
  }

  function complete(agent: { handle: string }) {
    if (!mention) return;
    const next = `${content.slice(0, mention.start)}@${agent.handle} ${content.slice(mention.end)}`;
    const caret = mention.start + agent.handle.length + 2;
    change(next);
    setMention(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(caret, caret);
    });
  }

  const routingIntent = JSON.stringify(recipients);
  const submittedReferences = referenceInputs(references);
  const retry = retryForIntent(
    readStored(`request:${key}`),
    content.trim(),
    threadId,
    routingIntent,
    readStored(`routing:${key}`),
    submittedReferences,
  );

  const sendDisabled =
    !privateDraft.loaded ||
    pending ||
    uploads.length > 0 ||
    needsRecipient ||
    (!membersReady && !postOnly && !retry) ||
    !content.trim() ||
    (!available && hasAgentWork && !retry);

  async function send() {
    if (sendDisabled) return;
    const text = content.trim();
    const unknown = unresolvedMentions(text, members).filter(
      (handle) =>
        !team.members.some(
          (person) => person.enabled && person.username === handle,
        ),
    );
    if (!retry && recipients?.length !== 0 && unknown.length) {
      setError(
        `${unknown.map((handle) => `@${handle}`).join(', ')} is not a team member or an enabled agent in this room. Check the handle, or choose Post only.`,
      );
      return;
    }
    const request =
      retry ??
      requestForDraft('', {
        content: text,
        references: submittedReferences,
        threadRootId: threadId,
        ...(effective !== undefined ? { recipientAgentIds: effective } : {}),
        ...(postOnly ? { postOnly: true } : {}),
        ...(hasAgentWork ? { runnerRevision: room.runnerRevision ?? 0 } : {}),
      });
    writeStored(`sent-handoff:${key}`, handoff);
    writeStored(`routing:${key}`, routingIntent);
    writeStored(`request:${key}`, JSON.stringify(request));
    setPending(true);
    setError('');
    try {
      await workspaceApi.send(room.id, request);
      acknowledgeDraft(key, request);
      setAttachmentsOpen(false);
      void privateDraft.flush();
      setMention(null);
      onSent();
    } catch (error) {
      if (
        error instanceof APIError &&
        error.code === 'runner_revision_conflict'
      ) {
        writeStored(`request:${key}`, '');
        onSent();
      }
      setError(
        error instanceof APIError
          ? error
          : error instanceof Error
            ? error.message
            : 'Your message could not be sent. Your draft is preserved.',
      );
    } finally {
      setPending(false);
    }
  }

  const setup = () =>
    void team.navigate({
      app: 'settings',
      section: 'readiness',
      roomId: room.id,
      fromDiscussion: true,
    });
  const showAutomation =
    !pending && !uploads.length && !postOnly && !hasAgentWork && automationMode;
  const discussionLabel = threadId ? 'Thread discussion' : 'Room discussion';
  const recipientLabel =
    !membersReady && !postOnly
      ? 'Choose recipients'
      : needsRecipient
        ? 'Choose an agent'
        : postOnly
          ? 'Post only'
          : effective.length
            ? effective
                .map(
                  (id) =>
                    members.find((member) => member.id === id)?.name ??
                    'Unavailable agent',
                )
                .join(', ')
            : discussionLabel;

  return (
    <form
      className={`workspace-composer ${dragging ? 'is-file-drop' : ''}`}
      aria-label={threadId ? 'Thread composer' : 'Room composer'}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current += 1;
        if (!pending) setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = pending ? 'none' : 'copy';
      }}
      onDragLeave={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        dragDepth.current = 0;
        setDragging(false);
        if (
          Array.from(event.dataTransfer.items).some(
            (item) => item.webkitGetAsEntry?.()?.isDirectory,
          )
        ) {
          setError(
            'Attach individual files here. To use a registered Runner directory, open Files → Import from Runner.',
          );
          return;
        }
        attach(Array.from(event.dataTransfer.files));
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <RoomContacts
        members={members}
        selected={effective}
        ready={privateDraft.loaded && membersReady}
        onChoose={(id) => address([id])}
      />
      {dragging && (
        <p className="workspace-drop-hint">
          Drop files to attach to this message
        </p>
      )}
      <ComposerRoutingBar
        recipientTrigger={recipientTrigger}
        recipientPickerId={recipientPickerId}
        picking={picking}
        hasAgentWork={hasAgentWork}
        recipientLabel={recipientLabel}
        needsRecipient={needsRecipient}
        postOnly={postOnly}
        available={available}
        isAdmin={user.role === 'admin'}
        threadId={threadId}
        onTogglePicking={() => {
          setMention(null);
          setPicking(!picking);
        }}
        onClosePicking={() => setPicking(false)}
        onAddress={address}
        onSetup={setup}
      />
      <div className="workspace-composer-context" ref={context}>
        {picking && (
          <ComposerRecipientPicker
            id={recipientPickerId}
            disabled={!privateDraft.loaded}
            handoff={handoff}
            discussionLabel={discussionLabel}
            mentioned={mentioned}
            postOnly={postOnly}
            members={members}
            recipients={recipients}
            onClose={() => {
              setPicking(false);
              recipientTrigger.current?.focus();
            }}
            onAddress={address}
            onChoose={choose}
            onDone={() => {
              setPicking(false);
              input.current?.focus();
            }}
          />
        )}
        {referenceNote && (
          <p className="workspace-reference-note" role="status">
            {referenceNote}
          </p>
        )}
        {attachmentCount > 0 && (
          <div
            className="workspace-draft-attachments"
            data-expanded={attachmentsOpen}
          >
            <References
              references={references}
              resources={resources}
              onSource={onSource}
              onRemove={(index) =>
                writeStored(
                  `references:${key}`,
                  JSON.stringify(
                    references.filter((_, position) => position !== index),
                  ),
                )
              }
            />
            <UploadAttachments
              entries={uploads}
              draftKey={key}
              onError={setError}
            />
          </div>
        )}
      </div>
      <div
        className="workspace-composer-input"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setMention(null);
        }}
      >
        <ComposerMentions
          id={mentionListId}
          suggestions={suggestions}
          suggestionIndex={suggestionIndex}
          activeMention={activeMention}
          onSelect={complete}
        />
        <textarea
          ref={input}
          className="p9-field"
          disabled={!privateDraft.loaded}
          aria-label={threadId ? 'Message thread' : `Message ${room.name}`}
          placeholder={
            postOnly
              ? 'Write a message…'
              : hasAgentWork
                ? 'Describe what you need…'
                : members.some((member) => member.enabled)
                  ? 'Write a message or @mention an agent…'
                  : 'Write a message…'
          }
          value={content}
          onFocus={() => setPicking(false)}
          aria-controls={suggestions.length ? mentionListId : undefined}
          aria-autocomplete={suggestions.length ? 'list' : undefined}
          aria-activedescendant={
            activeMention ? `${mentionListId}-${activeMention}` : undefined
          }
          onChange={(event) => {
            change(event.target.value);
            const caret = event.target.selectionStart;
            const match = /(?:^|\s)@([a-zA-Z0-9_-]*)$/.exec(
              event.target.value.slice(0, caret),
            );
            setMention(
              match
                ? {
                    start: caret - match[1].length - 1,
                    end: caret,
                    query: match[1],
                  }
                : null,
            );
            setSuggestionIndex(0);
          }}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            if (
              suggestions.length &&
              ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)
            ) {
              event.preventDefault();
              if (event.key === 'Escape') setMention(null);
              else if (event.key === 'Enter')
                complete(suggestions[suggestionIndex] ?? suggestions[0]);
              else
                setSuggestionIndex(
                  (current) =>
                    (current +
                      (event.key === 'ArrowDown' ? 1 : -1) +
                      suggestions.length) %
                    suggestions.length,
                );
            } else if (
              event.key === 'Enter' &&
              (event.metaKey || event.ctrlKey)
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
      </div>
      {privateDraft.comparison && (
        <details open className="camp-draft-comparison">
          <summary>Private draft in the other session</summary>
          <pre>
            {privateDraft.comparison.value?.draft || 'No message text saved.'}
          </pre>
          <Button type="button" onClick={privateDraft.useRemote}>
            Use Other Draft
          </Button>
          <Button
            type="button"
            onClick={() => void privateDraft.resolveConflict()}
          >
            Save My Draft
          </Button>
        </details>
      )}
      {privateDraft.error && (
        <p className="app-error" role="alert">
          {privateDraft.error}{' '}
          <Button
            type="button"
            onClick={() => void privateDraft.inspectConflict()}
          >
            Compare Private Drafts
          </Button>
        </p>
      )}
      {error && (
        <p className="app-error" role="alert">
          {typeof error === 'string' ? error : error.message}{' '}
          {available &&
            error instanceof APIError &&
            [
              'runner_required',
              'runner_unavailable',
              'runner_forbidden',
            ].includes(error.code) &&
            (user.role === 'admin' ? (
              <Button type="button" onClick={setup}>
                Set up…
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void team.navigate({ app: 'agents' })}
              >
                Open Agents
              </Button>
            ))}
        </p>
      )}
      <div className="workspace-composer-actions">
        <Button
          className="workspace-attach-button"
          type="button"
          title="Up to 8 files, 8 MiB each"
          disabled={pending || attachmentCount >= 8}
          onClick={() => filePicker.current?.click()}
        >
          <PixelIcon name="document" size={16} />
          Attach files
        </Button>
        <input
          ref={filePicker}
          className="workspace-upload-input"
          type="file"
          multiple
          aria-label="Choose files to attach"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            attach(files);
          }}
        />
        {attachmentCount > 0 && (
          <button
            type="button"
            className="workspace-text-button workspace-attachments-toggle"
            aria-expanded={attachmentsOpen}
            aria-live="polite"
            onClick={() => {
              setPicking(false);
              setAttachmentsOpen(!attachmentsOpen);
              if (context.current) context.current.scrollTop = 0;
            }}
          >
            <span aria-hidden="true">{attachmentsOpen ? '▾' : '▸'} </span>
            Attachments ({attachmentCount}) · {attachmentState}
          </button>
        )}
        <span className="workspace-description">
          {pending ? (
            'Sending… You can keep writing.'
          ) : showAutomation ? (
            automationMode === 'auto' ? (
              'Room automation may start a collaboration.'
            ) : (
              'Room automation may assess this post using a model.'
            )
          ) : uploads.length ? (
            <span className="workspace-upload-hint">
              {uploadFailed
                ? 'Retry or remove unfinished attachments'
                : 'Waiting for attachments…'}
            </span>
          ) : (
            <span className="workspace-keyboard-hint">
              Ctrl / ⌘ + Return to send
            </span>
          )}
        </span>
        <Button type="submit" disabled={sendDisabled}>
          {pending
            ? 'Sending…'
            : effective.length > 1
              ? `Send to ${effective.length} Agents`
              : hasAgentWork
                ? 'Send to Agent'
                : 'Post'}
        </Button>
      </div>
      {references.some(
        (reference) =>
          reference.kind === 'file' &&
          /\.(png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic)$/i.test(
            reference.path ?? '',
          ),
      ) && (
        <p className="workspace-description workspace-attachment-note">
          Images and scanned text are not read.
        </p>
      )}
    </form>
  );
}
