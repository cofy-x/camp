import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { DesktopAPI } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import { writeStored } from '../../shared/tabState';
import type { SourceEvent } from '../source-events/api';
import {
  workspaceApi,
  type Message,
  type Reference,
  type Run,
  type RunTimeline,
} from './api';
import { useWorkspaceView } from './useWorkspaceView';
import { useWorkspace } from './useWorkspace';
import { conversationKey, addDraftReferences } from './conversationState';
import { prepareHandoff } from './prepareHandoff';
import { findRunReply } from './runMessages';

export function useWorkspaceNavigation(desktop: DesktopAPI) {
  const team = useTeam();
  const handledNavigation = useRef(0);
  const navigationRequest = useRef(0);
  useEffect(
    () => () => {
      navigationRequest.current++;
    },
    [],
  );
  const view = useWorkspaceView();
  const { panel, setPanel, setInspect, setTaskId, setReviewId } = view;
  const [managementView, setManagementView] = useState<'settings' | 'activity'>(
    'settings',
  );
  const [managementRequest, setManagementRequest] = useState(0);
  const [managementSource, setManagementSource] = useState<string>();
  const [memoryMessage, setMemoryMessage] = useState<Message>();
  const [memoryRequest, setMemoryRequest] = useState(0);
  const [sourceId, setSourceId] = useState('');
  const [sourceRequest, setSourceRequest] = useState(0);
  const [actionError, setActionError] = useState('');
  const resetRemovedRoom = useCallback(() => {
    navigationRequest.current++;
    setPanel('chat');
    setMemoryMessage(undefined);
    setManagementSource(undefined);
    setManagementView('settings');
    setSourceId('');
    setActionError('');
  }, [setPanel]);
  const workspace = useWorkspace(resetRemovedRoom);
  useLayoutEffect(() => {
    if (workspace.roomsDenied) navigationRequest.current++;
  }, [workspace.roomsDenied]);
  const { room, roomId, threadId, agents } = workspace;
  useEffect(() => {
    const intent = team.navigation;
    if (
      workspace.roomsDenied ||
      !intent ||
      handledNavigation.current === intent.revision
    )
      return;
    handledNavigation.current = intent.revision;
    const request = ++navigationRequest.current;
    const teamRequest = team.getNavigationRevision();
    if (intent.app && intent.app !== 'workspace') return;
    workspace.selectConversation(intent.roomId, intent.threadId);
    if (intent.ruleSourceId) {
      setManagementView('settings');
      setManagementSource(intent.ruleSourceId);
      setManagementRequest((value) => value + 1);
      setPanel('automation');
    } else {
      setPanel(intent.taskId ? 'tasks' : intent.reviewId ? 'reviews' : 'chat');
    }
    setTaskId(intent.taskId ?? '');
    setReviewId(
      intent.reviewId ?? '',
      intent.reviewRevision === undefined && intent.reviewCommit === undefined
        ? undefined
        : intent.revision,
      intent.reviewRevision,
      intent.reviewCommit,
    );
    setInspect(intent.taskId ? '' : (intent.runId ?? ''));
    if (intent.handoff) {
      try {
        prepareHandoff(
          intent.roomId,
          intent.handoff.message,
          intent.handoff.run,
        );
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : 'Could not prepare the request.',
        );
      }
    } else if (intent.reference) {
      try {
        const key = conversationKey(intent.roomId, intent.threadId);
        if (
          roomId !== intent.roomId ||
          threadId !== (intent.threadId ?? '') ||
          panel !== 'chat' ||
          !workspace.conversationReady
        )
          writeStored(
            `draft-seed:${key}`,
            JSON.stringify({ references: [intent.reference] }),
          );
        addDraftReferences(key, [intent.reference]);
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : 'Could not add this source.',
        );
      }
    }
    if (
      intent.messageId &&
      !intent.reviewId &&
      !intent.taskId &&
      !intent.threadId
    )
      void workspaceApi
        .message(intent.roomId, intent.messageId)
        .then(async ({ message }) => {
          if (
            navigationRequest.current !== request ||
            teamRequest !== team.getNavigationRevision() ||
            !(await flushPrivateDrafts()) ||
            navigationRequest.current !== request ||
            teamRequest !== team.getNavigationRevision()
          )
            return;
          workspace.selectConversation(
            intent.roomId,
            message.threadRootId,
            message.id,
          );
          setSourceId(message.id);
          setSourceRequest((value) => value + 1);
        })
        .catch((error: unknown) => {
          if (navigationRequest.current !== request) return;
          setActionError(
            error instanceof Error
              ? error.message
              : 'Could not open this message.',
          );
        });
  }, [
    team,
    workspace,
    roomId,
    threadId,
    panel,
    setInspect,
    setPanel,
    setReviewId,
    setTaskId,
  ]);

  // Deferred work may finish after another Team destination or window has taken focus.
  function trackSelection() {
    const request = navigationRequest.current;
    const teamRequest = team.getNavigationRevision();
    const activation = desktop.getActivationRevision();
    return () =>
      navigationRequest.current === request &&
      teamRequest === team.getNavigationRevision() &&
      activation === desktop.getActivationRevision();
  }

  function invalidate() {
    navigationRequest.current++;
  }

  function beginNavigation() {
    team.cancelNavigation();
    invalidate();
    return trackSelection();
  }

  async function navigate(change: () => void) {
    const current = beginNavigation();
    if ((await flushPrivateDrafts()) && current()) change();
  }

  function move(change: () => void) {
    team.cancelNavigation();
    navigationRequest.current++;
    change();
  }

  function showRoom(id: string) {
    return navigate(() => {
      workspace.selectRoom(id);
      setPanel('chat');
      setInspect('');
      setActionError('');
      setMemoryMessage(undefined);
    });
  }

  function openManagement(mode: 'settings' | 'activity') {
    void navigate(() => {
      setManagementView(mode);
      setManagementSource(undefined);
      setManagementRequest((value) => value + 1);
      setPanel('automation');
    });
  }

  function back() {
    move(() => {
      setPanel('chat');
      setInspect('');
    });
  }

  function openWork(id = '', event?: SourceEvent) {
    if (!room) return;
    navigationRequest.current++;
    void team.navigate({
      app: 'work',
      roomId: room.id,
      workItemId: id || undefined,
      sourceEvent: event,
    });
  }

  async function followMessage(message: Message) {
    if (!room) return;
    navigationRequest.current++;
    await team.navigate({
      app: 'work',
      roomId: room.id,
      sourceMessage: message,
    });
  }

  function rememberMessage(message?: Message) {
    void navigate(() => {
      setMemoryMessage(message);
      setMemoryRequest((value) => value + 1);
      setPanel('memory');
      setInspect('');
    });
  }

  function addReference(reference: Reference) {
    if (!room) return;
    try {
      const key = conversationKey(room.id, threadId);
      writeStored(
        `draft-seed:${key}`,
        JSON.stringify({ references: [reference] }),
      );
      addDraftReferences(key, [reference]);
      setActionError('');
      back();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Could not add reference.',
      );
    }
  }

  // Flush again after a lookup because the user may have typed while it was pending.
  async function lookup<T>(
    load: () => Promise<T>,
    apply: (value: T) => void,
    fallback: string,
  ) {
    const current = beginNavigation();
    if (!(await flushPrivateDrafts()) || !current()) return;
    try {
      const value = await load();
      if (!current() || !(await flushPrivateDrafts()) || !current()) return;
      apply(value);
      setActionError('');
      back();
    } catch (error) {
      if (current())
        setActionError(error instanceof Error ? error.message : fallback);
    }
  }

  async function askAgent(message: Message, run?: Run | RunTimeline) {
    if (!room) return;
    // Handoffs need complete frozen sources. Discussion only loads them on demand.
    const runId = run?.id || message.runId;
    await lookup(
      async () => (runId ? (await workspaceApi.run(runId)).run : undefined),
      (fullRun) => {
        prepareHandoff(
          room.id,
          message,
          fullRun,
          agents.find((agent) => agent.id === message.agentId)?.name,
        );
        workspace.selectThread(message.threadRootId);
        setSourceId('');
      },
      'Could not prepare the request.',
    );
  }

  async function openSource(messageId: string) {
    if (!room) return;
    await lookup(
      () => workspaceApi.message(room.id, messageId),
      ({ message }) => {
        workspace.selectConversation(room.id, message.threadRootId, message.id);
        setSourceId(message.id);
        setSourceRequest((current) => current + 1);
      },
      'Could not open the source message.',
    );
  }

  async function askFromRun(run: RunTimeline) {
    const visible = workspace.messages.find(
      (message) => message.runId === run.id && message.authorKind === 'agent',
    );
    if (visible) return askAgent(visible, run);
    invalidate();
    const current = trackSelection();
    try {
      const reply = await findRunReply(run);
      if (current() && reply) await askAgent(reply, run);
    } catch (error) {
      if (current())
        setActionError(
          error instanceof Error
            ? error.message
            : 'Could not load the result message.',
        );
    }
  }

  return {
    workspace,
    view,
    managementView,
    managementRequest,
    managementSource,
    memoryMessage,
    memoryRequest,
    sourceId,
    sourceRequest,
    actionError,
    setActionError,
    trackSelection,
    invalidate,
    navigate,
    move,
    showRoom,
    back,
    openWork,
    followMessage,
    rememberMessage,
    openManagement,
    addReference,
    askAgent,
    askFromRun,
    openSource,
  };
}

export type WorkspaceNavigation = ReturnType<typeof useWorkspaceNavigation>;
