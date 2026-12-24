import type { AppDefinition } from '@cofy-x/camp-platinum';
import { aboutApp } from '../features/welcome/definition';
import { workspaceApp } from '../features/workspace/definition';

import { Inbox } from '../team/Inbox';
import { DesktopSurface } from './DesktopSurface';
import { mainWindow } from './MainWindow';
import { runnersApp } from '../features/runners/definition';
import { agentsApp } from '../features/agents/definition';
import { settingsApp } from '../features/settings/definition';

import { lazyApplication } from '../shared/desktop/lazyApplication';

const galleryApp: AppDefinition | undefined = import.meta.env.DEV
  ? {
      id: 'gallery',
      title: 'Platinum Controls',
      icon: 'gallery',
      component: lazyApplication(
        'src/features/gallery/Gallery.tsx',
        () => import('../features/gallery/Gallery'),
        (module) => module.Gallery,
      ),
      defaultSize: { width: 440, height: 460 },
      minSize: { width: 310, height: 310 },
    }
  : undefined;

export function createAppRegistry(): AppDefinition[] {
  return [
    {
      id: 'desktop',
      title: 'Camp',
      icon: 'computer',
      component: DesktopSurface,
      home: true,
      defaultSize: { width: 780, height: 464 },
      minSize: { width: 350, height: 290 },
    },
    mainWindow(
      'work',
      lazyApplication(
        'src/features/workitems/Work.tsx',
        () => import('../features/workitems/Work'),
        (module) => module.Work,
      ),
    ),
    mainWindow('inbox', Inbox),
    mainWindow(
      'library',
      lazyApplication(
        'src/features/library/Library.tsx',
        () => import('../features/library/Library'),
        (module) => module.Library,
      ),
    ),
    workspaceApp,
    { ...agentsApp, launchable: false },
    { ...runnersApp, launchable: false },
    settingsApp,
    aboutApp,
    ...(galleryApp ? [galleryApp] : []),
  ];
}
