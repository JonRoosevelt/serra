import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import { createAppUpdater } from '../app/main/app-updater.ts';
import { menuTemplate } from '../app/main/menu.ts';
import { defaultPrefs, memoryPrefs, mergePrefs, readPrefs } from '../app/main/prefs.ts';
import { trayUpdateItem } from '../app/main/tray.logic.ts';
import { createUpdateNotificationTracker } from '../app/main/update-notifications.logic.ts';
import {
  inAppUpdatePrompt, ringDash, settingsUpdateBadge, shortVersion, sidebarUpdateView, UPDATES_PATH,
} from '../app/renderer/shell/update.logic.ts';
import type { AppRelease, AppUpdateView } from '../src/app-updates.ts';
import { updatesHandlers } from '../src/handlers/updates.ts';
import { stoppedStatusSource } from '../src/status-source.ts';
import { engineContext, type AppContext } from './fakes/app-context.ts';

const release = (version = '0.1.0-alpha.12'): AppRelease => ({
  version,
  prerelease: version.includes('-'),
  notes: '## Added\n- Update alerts',
  publishedAt: '2026-12-01T10:00:00Z',
  url: `https://github.com/acme/project/releases/tag/v${version}`,
  dmg: { name: `Serra-${version}-arm64.dmg`, url: 'https://example.test/dmg', size: 100_000_000 },
  sums: { url: 'https://example.test/SHA256SUMS' },
});

const view = (phase: object): AppUpdateView =>
  ({ current: '0.1.0-alpha.11', prereleases: { on: true, choice: null, byDefault: true }, updatedFrom: null, ...phase }) as AppUpdateView;

test('OS update tracker notifies once per version when unfocused, coordinates with in-app prompt, and notifies when ready', () => {
  let saved: string | null = null;
  const tracker = createUpdateNotificationTracker({
    getNotifiedAvailable: () => saved,
    setNotifiedAvailable: (version) => { saved = version; },
  });

  // Idle / checking never notify.
  assert.equal(tracker.onUpdate(view({ state: 'idle' }), { windowFocused: false }), null);
  assert.equal(tracker.onUpdate(view({ state: 'checking' }), { windowFocused: false }), null);

  // Focused window defers available notification to the in-app card without persisting from main.
  const v12 = release('0.1.0-alpha.12');
  assert.equal(tracker.onUpdate(view({ state: 'available', release: v12, checkedAt: '2026-12-01T10:01:00Z' }), { windowFocused: true }), null);
  assert.equal(saved, null);

  // Unfocused window notifies once and persists the version; 6h re-checks do not repeat it.
  const first = tracker.onUpdate(view({ state: 'available', release: v12, checkedAt: '2026-12-01T10:02:00Z' }), { windowFocused: false });
  assert.deepEqual(first, {
    kind: 'available',
    version: '0.1.0-alpha.12',
    title: 'Serra 0.1.0-alpha.12 is available',
    body: 'Click to view release notes and download.',
    target: '/settings/updates',
  });
  assert.equal(saved, '0.1.0-alpha.12');
  assert.equal(tracker.onUpdate(view({ state: 'available', release: v12, checkedAt: '2026-12-01T16:02:00Z' }), { windowFocused: false }), null);

  // A newer version notifies again.
  const v13 = release('0.1.0-alpha.13');
  const next = tracker.onUpdate(view({ state: 'available', release: v13, checkedAt: '2026-12-02T10:00:00Z' }), { windowFocused: false });
  assert.equal(next?.version, '0.1.0-alpha.13');
  assert.equal(saved, '0.1.0-alpha.13');

  // Ready state: silent when focused, notifies once per version when unfocused.
  assert.equal(tracker.onUpdate(view({ state: 'ready', release: v13, install: { kind: 'replace' } }), { windowFocused: true }), null);
  assert.deepEqual(tracker.onUpdate(view({ state: 'ready', release: v13, install: { kind: 'replace' } }), { windowFocused: false }), {
    kind: 'ready',
    version: '0.1.0-alpha.13',
    title: 'Serra 0.1.0-alpha.13 is ready',
    body: 'Click to open Updates and restart.',
    target: '/settings/updates',
  });
  assert.equal(tracker.onUpdate(view({ state: 'ready', release: v13, install: { kind: 'replace' } }), { windowFocused: false }), null);

  const v14 = release('0.1.0-alpha.14');
  assert.equal(
    tracker.onUpdate(view({ state: 'ready', release: v14, install: { kind: 'installer', reason: 'dmg', folder: 'Applications' } }), { windowFocused: false })?.body,
    'Click to open Updates and install.',
  );
});

test('sidebar update view, Settings badge, shortVersion, and ringDash map every update state', () => {
  assert.equal(shortVersion('0.1.0-alpha.12'), 'alpha.12');
  assert.equal(shortVersion('0.2.0'), '0.2.0');
  assert.equal(shortVersion('1.2.3-very-long-prerelease-tag'), '1.2.3\u2011very-long-prerelease-tag');

  assert.equal(ringDash(null, 6).indeterminate, true);
  assert.equal(ringDash(50, 6).indeterminate, false);
  assert.match(ringDash(50, 6).dash, /^18\.85 37\.70$/);

  assert.equal(sidebarUpdateView(null), null);
  assert.equal(settingsUpdateBadge(null), null);
  for (const state of ['unavailable', 'idle', 'checking', 'up-to-date', 'no-build']) {
    const current = view({ state, reason: 'src', checkedAt: '2026-12-01T10:00:00Z', version: '0.2.0', url: 'https://example.test' });
    assert.equal(sidebarUpdateView(current), null, state);
    assert.equal(settingsUpdateBadge(current), null, state);
  }

  const v12 = release('0.1.0-alpha.12');
  assert.deepEqual(sidebarUpdateView(view({ state: 'available', release: v12, checkedAt: '2026-12-01T10:00:00Z' })), {
    kind: 'available',
    version: '0.1.0-alpha.12',
    short: 'alpha.12',
    label: 'Update available',
    title: 'Serra 0.1.0\u2011alpha.12 is available',
    ariaLabel: 'Serra 0.1.0\u2011alpha.12 is available. Open Updates.',
  });
  assert.deepEqual(settingsUpdateBadge(view({ state: 'available', release: v12, checkedAt: '2026-12-01T10:00:00Z' })), {
    text: 'New',
    tone: 'up',
    ariaLabel: 'Update available',
  });

  const dl = view({ state: 'downloading', release: v12, received: 62_000_000, total: 100_000_000 });
  assert.equal(sidebarUpdateView(dl)?.kind, 'downloading');
  assert.deepEqual(settingsUpdateBadge(dl), { text: '62%', tone: 'muted', ariaLabel: 'Downloading update' });

  const verifying = view({ state: 'verifying', release: v12 });
  assert.equal(sidebarUpdateView(verifying)?.kind, 'verifying');
  assert.equal(settingsUpdateBadge(verifying)?.text, '…');

  const readyReplace = view({ state: 'ready', release: v12, install: { kind: 'replace' } });
  assert.deepEqual(sidebarUpdateView(readyReplace), {
    kind: 'ready',
    version: '0.1.0-alpha.12',
    short: 'alpha.12',
    label: 'Update ready',
    action: 'install',
    actionLabel: 'Restart to update',
    ariaLabel: 'Serra 0.1.0\u2011alpha.12 is ready to install',
  });
  assert.deepEqual(settingsUpdateBadge(readyReplace), { text: 'Ready', tone: 'up', ariaLabel: 'Update ready' });

  const readyInstaller = view({ state: 'ready', release: v12, install: { kind: 'installer', reason: 'dmg', folder: 'Applications' } });
  const installerView = sidebarUpdateView(readyInstaller);
  assert.equal(installerView?.kind === 'ready' ? installerView.actionLabel : null, 'Open installer');

  assert.equal(sidebarUpdateView(view({ state: 'installing', release: v12 }))?.kind, 'installing');

  assert.equal(sidebarUpdateView(view({ state: 'error', stage: 'check', message: 'offline' })), null);
  assert.equal(sidebarUpdateView(view({ state: 'error', stage: 'download', message: 'stalled', release: v12 }))?.kind, 'error');
  assert.deepEqual(settingsUpdateBadge(view({ state: 'error', stage: 'verify', message: 'checksum', release: v12 })), {
    text: 'Failed',
    tone: 'down',
    ariaLabel: 'Update failed',
  });
});

test('in-app update prompt shows once per release outside Updates and Setup', () => {
  const v12 = release('0.1.0-alpha.12');
  const available = view({ state: 'available', release: v12, checkedAt: '2026-12-01T10:00:00Z' });

  assert.deepEqual(
    inAppUpdatePrompt({ view: available, pathname: '/knowledge/pages', notifiedVersion: null, dismissedVersion: null }),
    {
      kind: 'show',
      version: '0.1.0-alpha.12',
      title: 'Serra 0.1.0\u2011alpha.12 is available',
      body: 'A newer version is ready to download.',
    },
  );
  assert.deepEqual(
    inAppUpdatePrompt({ view: available, pathname: UPDATES_PATH, notifiedVersion: null, dismissedVersion: null }),
    { kind: 'mark-seen', version: '0.1.0-alpha.12' },
  );
  assert.deepEqual(
    inAppUpdatePrompt({ view: available, pathname: '/setup/slack', notifiedVersion: null, dismissedVersion: null }),
    { kind: 'none' },
  );
  assert.deepEqual(
    inAppUpdatePrompt({ view: available, pathname: '/jobs/needs-you', notifiedVersion: '0.1.0-alpha.12', dismissedVersion: null }),
    { kind: 'none' },
  );
  assert.deepEqual(
    inAppUpdatePrompt({ view: available, pathname: '/jobs/needs-you', notifiedVersion: null, dismissedVersion: '0.1.0-alpha.12' }),
    { kind: 'none' },
  );
  assert.deepEqual(
    inAppUpdatePrompt({ view: view({ state: 'up-to-date', checkedAt: '2026-12-01T10:00:00Z' }), pathname: '/jobs/needs-you', notifiedVersion: null, dismissedVersion: null }),
    { kind: 'none' },
  );
});

test('trayUpdateItem maps app update states for the macOS menubar', () => {
  const v12 = release('0.1.0-alpha.12');
  assert.equal(trayUpdateItem(null), null);
  assert.equal(trayUpdateItem(view({ state: 'up-to-date', checkedAt: '2026-12-01T10:00:00Z' })), null);
  assert.deepEqual(trayUpdateItem(view({ state: 'available', release: v12, checkedAt: '2026-12-01T10:00:00Z' })), {
    label: 'Update available (0.1.0-alpha.12)…',
    enabled: true,
  });
  assert.deepEqual(trayUpdateItem(view({ state: 'downloading', release: v12, received: 62, total: 100 })), {
    label: 'Downloading update (62%)…',
    enabled: true,
  });
  assert.deepEqual(trayUpdateItem(view({ state: 'verifying', release: v12 })), { label: 'Checking update…', enabled: true });
  assert.deepEqual(trayUpdateItem(view({ state: 'ready', release: v12, install: { kind: 'replace' } })), {
    label: 'Restart to update (0.1.0-alpha.12)…',
    enabled: true,
  });
  assert.deepEqual(trayUpdateItem(view({ state: 'ready', release: v12, install: { kind: 'installer', reason: 'dmg', folder: 'Applications' } })), {
    label: 'Install update (0.1.0-alpha.12)…',
    enabled: true,
  });
  assert.deepEqual(trayUpdateItem(view({ state: 'installing', release: v12 })), {
    label: 'Installing update (0.1.0-alpha.12)…',
    enabled: false,
  });
});

test('prefs store validates and falls back for updateNotifiedVersion', () => {
  assert.equal(defaultPrefs.updateNotifiedVersion, null);
  assert.equal(mergePrefs(defaultPrefs, { updateNotifiedVersion: '0.1.0-alpha.12' }).updateNotifiedVersion, '0.1.0-alpha.12');
  assert.throws(() => mergePrefs(defaultPrefs, { updateNotifiedVersion: 123 }), /version or null/);
  assert.throws(() => mergePrefs(defaultPrefs, { updateNotifiedVersion: 'x'.repeat(100) }), /version or null/);
  assert.equal(readPrefs({ updateNotifiedVersion: 42 }).updateNotifiedVersion, null);
  assert.equal(readPrefs({ updateNotifiedVersion: '0.1.0-alpha.12' }).updateNotifiedVersion, '0.1.0-alpha.12');
});

test('Check for Updates… appears in the application menu when openUpdates is supplied', () => {
  let updatesClicked = 0;
  const mac = menuTemplate(() => {}, 'darwin', () => { updatesClicked += 1; });
  const macItem = (mac[0]!.submenu as MenuItemConstructorOptions[]).find((entry) => entry.label === 'Check for Updates…');
  assert.ok(macItem);
  (macItem.click as () => void)();
  assert.equal(updatesClicked, 1);

  const linux = menuTemplate(() => {}, 'linux', () => {});
  assert.ok((linux[0]!.submenu as MenuItemConstructorOptions[]).some((entry) => entry.label === 'Check for Updates…'));
});

test('updates.appState returns the live app update view without touching a profile', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'serra-appstate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const context = (appUpdater?: ReturnType<typeof createAppUpdater>): AppContext => ({
    prefs: memoryPrefs(),
    runtime: { version: '0.1.0-alpha.11', electron: '0', node: '22', platform: 'darwin' },
    profileDirOrNull: () => null,
    profileDir: () => { throw new Error('No profile'); },
    status: stoppedStatusSource(),
    openExternal: async () => {},
    openPath: async () => {},
    ...(appUpdater ? { appUpdater } : {}),
  });

  const withoutUpdater = updatesHandlers(engineContext(context()));
  assert.equal(await withoutUpdater.appState(), null);

  const updater = createAppUpdater({
    current: '0.1.0-alpha.11',
    arch: 'arm64',
    unavailable: null,
    dir: join(dir, 'updates'),
    feedUrl: 'https://example.test/releases',
    bundlePath: join(dir, 'Serra.app'),
    fetch: async () => new Response(JSON.stringify([{
      tag_name: 'v0.1.0-alpha.12',
      name: 'v0.1.0-alpha.12',
      body: 'Notes',
      draft: false,
      prerelease: true,
      published_at: '2026-12-01T10:00:00Z',
      html_url: 'https://github.com/acme/project/releases/tag/v0.1.0-alpha.12',
      assets: [
        { name: 'Serra-0.1.0-alpha.12-arm64.dmg', browser_download_url: 'https://example.test/dmg', size: 1 },
        { name: 'SHA256SUMS', browser_download_url: 'https://example.test/sums', size: 1 },
      ],
    }])),
    getChoice: () => null,
    setChoice: () => {},
    quit: () => {},
    openPath: async () => {},
  });
  const handlers = updatesHandlers(engineContext(context(updater)));
  assert.equal((await handlers.appState())?.state, 'idle');
  await handlers.check();
  const after = await handlers.appState();
  assert.equal(after?.state, 'available');
  if (after?.state === 'available') assert.equal(after.release.version, '0.1.0-alpha.12');
});
