// Live app update state for the shell (sidebar footer, Settings badge, and in-app notification card).
// Reads initial memory state once and stays synced via main's `on.appUpdate` pushes across profile switches.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AppUpdateView } from '../../../src/app-updates.ts';
import { serra } from '../bridge.ts';

const Context = createContext<AppUpdateView | null>(null);

export const AppUpdateProvider = ({ children }: { children: ReactNode }) => {
  const [update, setUpdate] = useState<AppUpdateView | null>(null);

  useEffect(() => {
    const bridge = serra();
    if (!bridge) return;
    let live = true;
    const off = bridge.on.appUpdate((next) => { if (live) setUpdate(next); });
    bridge.updates.appState().then((current) => {
      if (live) setUpdate((seen) => seen ?? current);
    }, () => {});
    return () => { live = false; off(); };
  }, []);

  return <Context.Provider value={update}>{children}</Context.Provider>;
};

export const useAppUpdate = (): AppUpdateView | null => useContext(Context);
