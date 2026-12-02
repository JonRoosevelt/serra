// Layer 1 dismissible in-app notification card for available updates: portals into the toast corner (like StarPrompt)
// so it reaches the user on any screen outside Updates without stealing focus or blocking work.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { ArrowDownToLine, X } from 'lucide-react';
import { serra } from '../bridge.ts';
import { Button, useToast, useToastStack } from '../ui/index.ts';
import { useAppUpdate } from './app-update.tsx';
import { SETUP_PATH } from '../setup/setup.logic.ts';
import { inAppUpdatePrompt, UPDATES_PATH } from './update.logic.ts';

interface OpenPrompt {
  version: string;
  title: string;
  body: string;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const UpdateCard = ({
  prompt,
  onDismiss,
  onNotes,
  onDownload,
}: {
  prompt: OpenPrompt;
  onDismiss: () => void;
  onNotes: () => void;
  onDownload: () => void;
}) => {
  const id = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') { event.stopPropagation(); onDismiss(); }
  };
  return (
    <aside
      data-toast
      data-update-prompt
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-3.5 text-[13px] shadow-overlay"
    >
      <div className="flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-raised text-up" aria-hidden>
          <ArrowDownToLine size={16} strokeWidth={2} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={`${id}-title`} className="font-medium text-ink">{prompt.title}</h2>
          <p id={`${id}-body`} className="text-xs text-muted">{prompt.body}</p>
        </div>
        <Button variant="ghost" size="sm" aria-label="Dismiss update notification" className="-mt-1 -mr-1 px-1.5" onClick={onDismiss} icon={<X size={14} />} />
      </div>
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onNotes}>What’s new</Button>
        <Button variant="primary" size="sm" icon={<ArrowDownToLine size={13} aria-hidden />} onClick={onDownload}>Download</Button>
      </div>
    </aside>
  );
};

export const UpdatePrompt = () => {
  const update = useAppUpdate();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const stack = useToastStack();
  const toast = useToast();
  const [open, setOpen] = useState<OpenPrompt | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const shownVersion = useRef<string | null>(null);

  useEffect(() => {
    if (update?.state !== 'available') {
      shownVersion.current = null;
      setOpen(null);
      return;
    }
    const { version } = update.release;
    if (pathname === UPDATES_PATH || pathname.startsWith(SETUP_PATH) || dismissedVersion === version) {
      shownVersion.current = null;
      setOpen(null);
    }
    const bridge = serra();
    if (!bridge) return;
    if (shownVersion.current === version && pathname !== UPDATES_PATH && !pathname.startsWith(SETUP_PATH)) return;
    let live = true;
    bridge.app.getPrefs().then((prefs) => {
      if (!live) return;
      const decision = inAppUpdatePrompt({
        view: update,
        pathname,
        notifiedVersion: prefs.updateNotifiedVersion,
        dismissedVersion,
      });
      if (decision.kind === 'mark-seen') {
        void bridge.app.setPrefs({ updateNotifiedVersion: decision.version }).catch(() => {});
      } else if (decision.kind === 'show') {
        void bridge.app.setPrefs({ updateNotifiedVersion: decision.version }).catch(() => {});
        shownVersion.current = decision.version;
        setOpen({ version: decision.version, title: decision.title, body: decision.body });
      }
    }, () => {});
    return () => { live = false; };
  }, [update, pathname, dismissedVersion]);

  const dismiss = (): void => {
    if (!open) return;
    const { version } = open;
    shownVersion.current = null;
    setDismissedVersion(version);
    setOpen(null);
  };

  const openNotes = (): void => {
    dismiss();
    void navigate(UPDATES_PATH);
  };

  const startDownload = (): void => {
    const bridge = serra();
    dismiss();
    if (!bridge) return;
    bridge.updates.download().catch((error: unknown) => {
      toast({ message: message(error), tone: 'error' });
    });
  };

  if (!open || !stack) return null;
  return createPortal(<UpdateCard prompt={open} onDismiss={dismiss} onNotes={openNotes} onDownload={startDownload} />, stack);
};
