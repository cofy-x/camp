import type { AppDefinition } from '@cofy-x/camp-platinum';
import { Workspace } from './Workspace';

export const workspaceApp: AppDefinition = {
  id: 'workspace',
  title: 'Discussion',
  icon: 'conversation',
  component: Workspace,
  windowKey: () => 'main',
  defaultSize: { width: 940, height: 650 },
  minSize: { width: 360, height: 320 },
};
