import { useLayoutEffect, useRef, type ComponentType } from 'react';
import {
  PixelIcon,
  type AppDefinition,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { useTeam } from '../team/TeamContext';
import { CampMark } from '../shared/desktop/CampMark';
import './main-window.css';

export const destinations = [
  { id: 'work', title: 'Work', icon: 'clipboard' },
  { id: 'inbox', title: 'Inbox', icon: 'notes' },
  { id: 'library', title: 'Files', icon: 'folder' },
] as const;

export function mainWindow(
  id: (typeof destinations)[number]['id'],
  Content: ComponentType<AppWindowProps>,
): AppDefinition {
  const destination = destinations.find((entry) => entry.id === id)!;
  return {
    ...destination,
    stack: 'camp',
    windowKey: () => 'main',
    defaultSize: { width: 900, height: 650 },
    minSize: { width: 360, height: 340 },
    component: function MainWindow(props) {
      const { desktop, window } = props;
      const team = useTeam();
      const navigation = useRef<HTMLElement>(null);
      const count = team.attentionError ? '?' : team.attention?.total;
      const active = desktop.activeWindowId === window.id;
      useLayoutEffect(() => {
        if (active && document.activeElement === document.body)
          navigation.current
            ?.querySelector<HTMLButtonElement>('[aria-current]')
            ?.focus({ preventScroll: true });
      }, [active]);
      return (
        <div className="camp-main">
          <nav aria-label="Camp" ref={navigation}>
            <button
              className="camp-identity"
              type="button"
              aria-label="Show Desktop"
              title="Show Desktop"
              onClick={desktop.showDesktop}
            >
              <CampMark size={16} />
            </button>
            {destinations.map((entry) => (
              <button
                type="button"
                key={entry.id}
                aria-label={entry.title}
                aria-description={
                  entry.id === 'inbox'
                    ? team.attentionError
                      ? 'attention count unavailable'
                      : count
                        ? count === 1
                          ? '1 item needs your attention'
                          : count + ' items need your attention'
                        : undefined
                    : undefined
                }
                aria-current={entry.id === id ? 'page' : undefined}
                onClick={() => {
                  if (id !== entry.id) desktop.openApp(entry.id);
                  else if (id === 'work') void team.navigate({ app: 'work' });
                  else if (id === 'inbox') void team.navigate({ app: 'inbox' });
                }}
              >
                <PixelIcon name={entry.icon} size={16} />
                {entry.title}
                {entry.id === 'inbox' && (
                  <span className="camp-count" aria-live="polite">
                    {!!count && <strong title="Needs me">{count}</strong>}
                    {!!team.unreadActivity && (
                      <i aria-label="Unread activity" />
                    )}
                  </span>
                )}
              </button>
            ))}
            <div className="camp-nav-space" />
            <button
              type="button"
              aria-label="Discussion"
              title="Discussion"
              onClick={() => desktop.openApp('workspace')}
            >
              <PixelIcon name="conversation" size={16} />
              <span>Discussion</span>
            </button>
            <button
              type="button"
              aria-label="Settings"
              title="Settings"
              onClick={() => desktop.openApp('settings')}
            >
              <PixelIcon name="settings" size={16} />
              <span>Settings</span>
            </button>
          </nav>
          <div className="camp-surface">
            <Content {...props} />
          </div>
        </div>
      );
    },
  };
}
