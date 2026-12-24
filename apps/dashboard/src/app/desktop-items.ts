import type { DesktopAPI, DesktopIcon, MenuItem } from '@cofy-x/camp-platinum';
import { destinations } from './MainWindow';

export function createDesktopIcons(): DesktopIcon[] {
  return [
    ...destinations.map(({ id, title, icon }) => ({
      id: 'system:' + id,
      label: title,
      icon,
      appId: id,
    })),
    {
      id: 'system:workspace',
      label: 'Discussion',
      icon: 'conversation',
      appId: 'workspace',
    },
    {
      id: 'system:settings',
      label: 'Settings',
      icon: 'settings',
      appId: 'settings',
    },
  ];
}

export function createDesktopMenu(desktop: DesktopAPI): MenuItem[] {
  return [
    ...destinations.map(({ id, title }) => ({
      label: 'Open ' + title,
      action: () => desktop.openApp(id),
    })),
    { separator: true },
    ...(import.meta.env.DEV
      ? [
          {
            label: 'Platinum Controls…',
            action: () => desktop.openApp('gallery'),
          },
        ]
      : []),
    { label: 'Clean Up Desktop', action: desktop.arrangeIcons },
    { label: 'Settings…', action: () => desktop.openApp('settings') },
  ];
}
