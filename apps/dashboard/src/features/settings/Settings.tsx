import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import {
  Button,
  StatusBar,
  Select,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import { Appearance } from '../appearance/Appearance';
import { GitHubRepositories } from '../github-delivery/GitHubRepositories';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import { AccountAvatar } from '../identity/AccountAvatar';
import { GettingReady } from './GettingReady';
import { settingsApi } from './api';
import { useReadiness } from './useReadiness';
import {
  ModelPanel,
  modelEditsWarning,
  modelSavingWarning,
} from './ModelPanel';
import { TeamPanel } from './TeamPanel';
import { ServerSettings } from './ServerSettings';

const executionSections = [
  ['agents', 'Agents…'],
  ['runners', 'Runners…'],
];
const personalSections = [
  ['github', 'GitHub'],
  ['appearance', 'Appearance'],
  ['account', 'Account'],
];
const memberSections = [...executionSections, ...personalSections];
const adminSections = [
  ['readiness', 'Getting Ready'],
  ['models', 'Models'],
  ...executionSections,
  ['environments', 'Environments'],
  ['storage', 'Storage'],
  ['team', 'Team'],
  ...personalSections,
];
const credentialWarning =
  'Save or clear the GitHub credential edits before leaving.';

export function Settings(props: AppWindowProps) {
  const { user, signOut, signingOut } = useAccount();
  const team = useTeam();
  const { beforeClose } = props.desktop;
  const windowId = props.window.id;
  const content = useRef<HTMLElement>(null);
  const sections = user.role === 'admin' ? adminSections : memberSections;
  const [githubLocked, setGitHubLocked] = useState(false);
  const [modelBlock, setModelBlock] = useState('');
  const [setupRoomId, setSetupRoomId] = useState('');
  const [fromDiscussion, setFromDiscussion] = useState(false);
  const [selectedSection, setSection] = useState(
    user.role === 'admin' ? 'readiness' : 'account',
  );
  const section = sections.some(([id]) => id === selectedSection)
    ? selectedSection
    : 'account';
  const readiness = useReadiness(
    user.role === 'admin' &&
      section === 'readiness' &&
      props.desktop.activeWindowId === props.window.id &&
      !props.window.shaded,
  );
  const [error, setError] = useState('');
  const [testingModel, setTestingModel] = useState(false);
  const [testModelMessage, setTestModelMessage] = useState('');
  const [testModelError, setTestModelError] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function testModelConnection() {
    if (testingModel) return;
    setTestingModel(true);
    setTestModelMessage('');
    setTestModelError('');
    try {
      const result = await settingsApi.testModelConnection();
      if (!mounted.current) return;
      if (result.status === 'ready') setTestModelMessage(result.detail);
      else setTestModelError(result.detail);
      team.refresh();
    } catch (error) {
      if (!mounted.current) return;
      setTestModelError(
        error instanceof Error
          ? error.message
          : 'Could not test the model connection.',
      );
    } finally {
      if (mounted.current) setTestingModel(false);
    }
  }

  const exitBlock =
    section === 'models'
      ? modelBlock
      : section === 'github' && githubLocked
        ? credentialWarning
        : '';
  const applyModelBlock = useCallback((reason: string) => {
    setModelBlock(reason);
    setError((current) =>
      current === modelEditsWarning || current === modelSavingWarning
        ? reason
        : current,
    );
  }, []);

  function selectSection(next: string) {
    if (!sections.some(([id]) => id === next)) return;
    if (next === section) {
      if (next === 'readiness') content.current?.scrollTo(0, 0);
      return;
    }
    if (exitBlock) {
      setError(exitBlock);
      return;
    }
    if (next === 'agents' || next === 'runners') {
      void team.navigate({ app: next });
      return;
    }
    content.current?.scrollTo(0, 0);
    setSection(next);
    setError('');
  }

  const applyNavigation = useEffectEvent(selectSection);
  useEffect(() => {
    const intent = team.navigation;
    if (intent?.app !== 'settings' || !intent.section) return;
    if (intent.roomId) {
      setSetupRoomId(intent.roomId);
      setFromDiscussion(Boolean(intent.fromDiscussion));
    }
    applyNavigation(intent.section);
  }, [team.navigation]);
  useEffect(() => {
    if (section !== 'github' && section !== 'models') return;
    return beforeClose(windowId, () => {
      if (!exitBlock) return section !== 'github' || flushPrivateDrafts();
      setError(exitBlock);
      return false;
    });
  }, [beforeClose, windowId, section, exitBlock]);

  const sectionTitle = sections.find(([id]) => id === section)?.[1];
  useEffect(() => {
    props.desktop.setTitle(
      props.window.id,
      sectionTitle ? `${sectionTitle} — Settings` : 'Settings',
    );
  }, [props.desktop, props.window.id, sectionTitle]);
  return (
    <div className="camp-settings">
      <div className="camp-settings-chooser app-toolbar">
        <Select
          label="Control panel"
          value={section}
          onChange={(event) => selectSection(event.target.value)}
        >
          {sections.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
      </div>
      <div className="camp-settings-body">
        <nav
          className="camp-resource-nav app-control-nav"
          aria-label="Settings sections"
        >
          {sections.map(([id, title]) => (
            <button
              key={id}
              className={section === id ? 'selected' : ''}
              aria-current={section === id ? 'page' : undefined}
              onClick={() => selectSection(id)}
            >
              {title}
            </button>
          ))}
        </nav>
        <main ref={content} className="camp-settings-content">
          {error && section !== 'models' && (
            <p className="app-error" role="alert">
              {error}
            </p>
          )}
          {section === 'readiness' && (
            <GettingReady
              {...readiness}
              onRefresh={team.refresh}
              onTestModel={() => void testModelConnection()}
              testingModel={testingModel}
              testModelMessage={testModelMessage}
              testModelError={testModelError}
              onSection={selectSection}
              onRunners={(connect) =>
                void team.navigate({ app: 'runners', connect })
              }
              roomId={setupRoomId}
              onRoom={setSetupRoomId}
              onWork={() => props.desktop.openApp('work')}
              onDiscussion={
                fromDiscussion
                  ? () => props.desktop.openApp('workspace')
                  : undefined
              }
            />
          )}
          {section === 'models' && (
            <ModelPanel
              onSaved={team.refresh}
              onExitBlock={applyModelBlock}
              exitMessage={error}
              onReadiness={() => selectSection('readiness')}
            />
          )}
          {user.role === 'admin' && (
            <ServerSettings
              section={section}
              onRunners={() => selectSection('runners')}
              setError={setError}
            />
          )}
          {section === 'team' && <TeamPanel desktop={props.desktop} />}
          {section === 'github' && (
            <GitHubRepositories onLockChange={setGitHubLocked} />
          )}
          {section === 'appearance' && <Appearance {...props} />}
          {section === 'account' && (
            <>
              <div className="panel-heading camp-member-identity">
                <IdentityAvatar
                  avatar={
                    team.members.find((member) => member.id === user.id)
                      ?.avatar ?? user.avatar
                  }
                  kind="member"
                  size={40}
                />
                <h2>{user.name}</h2>
              </div>
              <p>
                @{user.username} ·{' '}
                {user.role === 'admin' ? 'Administrator' : 'Team member'}
              </p>
              <AccountAvatar
                user={
                  team.members.find((member) => member.id === user.id) ?? user
                }
                onSaved={team.refresh}
              />
              <p>Agent work continues after you sign out.</p>
              <Button
                disabled={signingOut}
                onClick={() =>
                  void signOut().catch((error: unknown) =>
                    setError(
                      error instanceof Error
                        ? error.message
                        : 'Could not sign out.',
                    ),
                  )
                }
              >
                {signingOut ? 'Signing out…' : 'Sign Out'}
              </Button>
            </>
          )}
        </main>
      </div>
      <StatusBar>
        <span>
          {['appearance', 'account'].includes(section)
            ? 'Personal settings'
            : 'Team settings'}
        </span>
        <span>
          {['appearance', 'account'].includes(section) ? user.name : team.name}
        </span>
      </StatusBar>
    </div>
  );
}
