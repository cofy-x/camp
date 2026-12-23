import { useEffect, useRef, useState } from 'react';
import { Button, Select, Tabs } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { useRead } from '../../shared/reads/useRead';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import type { Agent, Room, WorkspaceStatus } from '../workspace/api';
import type { GitHubSource } from '../github/api';
import { GitHubEvents } from '../github/GitHubEvents';
import { GitHubSources } from '../github/GitHubSources';
import { GitHubVerification } from '../github/GitHubSourceVerification';
import type { SourceEvent } from '../source-events/api';
import {
  roomPoliciesPath,
  type RoomPolicies,
  type AutomationPolicy,
} from './api';
import { sourceEventLabels as eventLabels } from '../source-events/event-labels';
import { PolicyEditor } from './AutomationPolicy';
import { CommentCredential } from './CommentCredential';
import { EventHistory } from './EventHistory';
import './automation.css';

export function Automation({
  room,
  members,
  onClose,
  onOpenTask,
  availability,
  initialView = 'settings',
  initialRequest,
  initialRuleSource,
  onTrackEvent,
  onOpenWorkItem,
}: {
  room: Room;
  members: Agent[];
  onClose: () => void;
  onOpenTask: (id: string) => void;
  availability?: Pick<WorkspaceStatus, 'available' | 'reason'>;
  initialView?: 'settings' | 'activity';
  initialRequest?: number;
  initialRuleSource?: string;
  onTrackEvent: (event: SourceEvent) => void;
  onOpenWorkItem: (id: string) => void;
}) {
  const { user } = useAccount();
  const sourcesRead = useRead<{ sources: GitHubSource[] }>(
    `/rooms/${encodeURIComponent(room.id)}/github-sources`,
  );
  const sources = sourcesRead.data?.sources ?? [];
  const [policies, setPolicies] = useState<AutomationPolicy[]>([]);
  const [selectedSource, setSourceId] = useState(initialRuleSource ?? 'room');
  const sourceId = sources.some((source) => source.id === selectedSource)
    ? selectedSource
    : 'room';
  const [activitySource, setActivitySource] = useState('');
  const [view, setView] = useState<string>(initialView);
  const [settingsVisited, setSettingsVisited] = useState(
    initialView === 'settings',
  );
  const [githubSelection, setGitHubSelection] = useState<string | null>(null);
  const navigation = useRef(0);
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    navigation.current++;
    setView(initialView);
    if (initialView === 'settings') setSettingsVisited(true);
    if (initialRuleSource) {
      setSourceId(initialRuleSource);
      backButton.current?.focus({ preventScroll: true });
    }
  }, [initialView, initialRequest, initialRuleSource]);
  useEffect(
    () => () => {
      navigation.current++;
    },
    [],
  );

  function navigate(action: () => void) {
    const expected = ++navigation.current;
    void flushPrivateDrafts().then((saved) => {
      if (saved && expected === navigation.current) action();
    });
  }

  const policiesRead = useRead<RoomPolicies>(roomPoliciesPath(room.id), {
    enabled: settingsVisited,
  });
  const ready = Boolean(policiesRead.data && sourcesRead.data);
  const error = policiesRead.error || sourcesRead.error;
  useEffect(() => {
    if (!policiesRead.data) return;
    setPolicies((current) => {
      const merged = new Map(
        current.map((policy) => [policy.sourceId, policy]),
      );
      for (const policy of policiesRead.data!.policies)
        if ((merged.get(policy.sourceId)?.revision ?? -1) <= policy.revision)
          merged.set(policy.sourceId, policy);
      return [...merged.values()];
    });
  }, [policiesRead.data]);

  function refreshPolicies() {
    void policiesRead.refresh();
    void sourcesRead.refresh();
  }

  const policy = policies.find((item) => item.sourceId === sourceId);
  const githubSource = sources.find((source) => source.id === sourceId);
  const sourceChoices = [
    ...sources.map((source) => ({
      id: source.id,
      label: source.repository,
      enabled: source.enabled,
    })),
  ];
  const sourceSelect = (
    <Select
      label="Event source"
      value={sourceId}
      onChange={(event) => {
        const next = event.target.value;
        navigate(() => setSourceId(next));
      }}
    >
      <option value="room">Room discussion</option>
      {sourceChoices.map((source) => (
        <option value={source.id} key={source.id}>
          {source.label}
          {!source.enabled ? ' (disabled)' : ''}
        </option>
      ))}
    </Select>
  );

  function saved(policy: AutomationPolicy) {
    setPolicies((current) => {
      if (
        current.some(
          (item) =>
            item.sourceId === policy.sourceId &&
            item.revision > policy.revision,
        )
      )
        return current;
      return [
        ...current.filter((item) => item.sourceId !== policy.sourceId),
        policy,
      ];
    });
  }

  return (
    <section
      className="workspace-panel automation-panel"
      aria-label="Room management"
    >
      <div className="workspace-panel-heading">
        <Button ref={backButton} onClick={onClose}>
          Back to Discussion
        </Button>
      </div>
      {error && (
        <p className="app-error" role="alert">
          {error} <Button onClick={refreshPolicies}>Retry</Button>
        </p>
      )}
      <Tabs
        label="Room management views"
        tabs={[
          { id: 'settings', label: 'Sources & rules' },
          { id: 'activity', label: 'Activity' },
        ]}
        value={view}
        onChange={(next) => {
          // Both views stay mounted, including draft recovery. A blocked
          // background draft must not prevent returning to its recovery view.
          navigation.current++;
          if (next === 'settings') setSettingsVisited(true);
          setView(next);
        }}
      >
        <div className="automation-activity" hidden={view !== 'activity'}>
          <div
            className="automation-event-page"
            hidden={githubSelection !== null}
          >
            <EventHistory
              key={activitySource}
              active={view === 'activity' && githubSelection === null}
              roomId={room.id}
              sourceId={activitySource}
              sources={sourceChoices}
              onSourceChange={setActivitySource}
              onOpenInbox={() => navigate(() => setGitHubSelection(''))}
              onOpenTask={onOpenTask}
              onReviewGitHub={(id) => navigate(() => setGitHubSelection(id))}
              onTrackEvent={onTrackEvent}
              onOpenWorkItem={onOpenWorkItem}
            />
          </div>
          {githubSelection !== null && (
            <GitHubEvents
              key={githubSelection}
              room={room}
              members={members}
              initialEventId={githubSelection}
              availability={availability}
              onOpenTask={onOpenTask}
              onClose={() => navigate(() => setGitHubSelection(null))}
            />
          )}
        </div>
        {settingsVisited && (
          <div hidden={view !== 'settings'} className="automation-settings">
            {!ready && !error && <p role="status">Loading settings…</p>}
            {ready && (
              <>
                <GitHubSources roomId={room.id} sources={sources} />
                <GitHubVerification
                  source={user.role === 'admin' ? githubSource : undefined}
                  ruleRevision={policy?.revision ?? 0}
                  eventLabel={(kind) => eventLabels[kind] ?? kind}
                  refreshPolicies={refreshPolicies}
                >
                  {sourceSelect}
                </GitHubVerification>
                {user.role === 'admin' ? (
                  <PolicyEditor
                    key={sourceId}
                    roomId={room.id}
                    sourceId={sourceId}
                    policy={policy}
                    members={members}
                    onSaved={saved}
                  />
                ) : (
                  <div className="automation-policy-summary">
                    <p>
                      {!policy?.enabled
                        ? 'Off'
                        : policy.mode === 'auto'
                          ? 'Auto'
                          : 'Observe'}
                    </p>
                    {policy?.rules && <p>{policy.rules}</p>}
                  </div>
                )}
                {user.role === 'admin' && policy && sourceId !== 'room' && (
                  <CommentCredential
                    key={sourceId}
                    policy={policy}
                    onSaved={saved}
                    onEditingBlocked={() => setView('settings')}
                  />
                )}
              </>
            )}
          </div>
        )}
      </Tabs>
    </section>
  );
}
