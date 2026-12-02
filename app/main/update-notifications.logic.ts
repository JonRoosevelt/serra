// OS notification rules for app updates: fire once per release when an update is available or ready while the
// window isn't focused, coordinating with the renderer via prefs.updateNotifiedVersion so checks never re-notify.
// Pure logic: kept free of Electron and Node so `node --test` can exercise it directly.
import type { AppUpdateView } from '../../src/app-updates.ts';

interface UpdateNotificationPlan {
  kind: 'available' | 'ready';
  version: string;
  title: string;
  body: string;
  target: '/settings/updates';
}

export interface UpdateNotificationTrackerOptions {
  getNotifiedAvailable(): string | null;
  setNotifiedAvailable(version: string): void;
}

export interface UpdateNotificationTracker {
  onUpdate(view: AppUpdateView, context: { windowFocused: boolean }): UpdateNotificationPlan | null;
}

export const createUpdateNotificationTracker = ({
  getNotifiedAvailable,
  setNotifiedAvailable,
}: UpdateNotificationTrackerOptions): UpdateNotificationTracker => {
  let notifiedReady: string | null = null;
  return {
    onUpdate: (view, context) => {
      switch (view.state) {
        case 'available': {
          const { version } = view.release;
          if (getNotifiedAvailable() === version || context.windowFocused) return null;
          setNotifiedAvailable(version);
          return {
            kind: 'available',
            version,
            title: `Serra ${version} is available`,
            body: 'Click to view release notes and download.',
            target: '/settings/updates',
          };
        }
        case 'ready': {
          const { version } = view.release;
          if (notifiedReady === version || context.windowFocused) return null;
          notifiedReady = version;
          return {
            kind: 'ready',
            version,
            title: `Serra ${version} is ready`,
            body: view.install.kind === 'replace' ? 'Click to open Updates and restart.' : 'Click to open Updates and install.',
            target: '/settings/updates',
          };
        }
        case 'unavailable':
        case 'idle':
        case 'checking':
        case 'up-to-date':
        case 'no-build':
        case 'downloading':
        case 'verifying':
        case 'installing':
        case 'error':
          return null;
      }
    },
  };
};
