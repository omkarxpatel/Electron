/**
 * The Stage: a second window that shows the VJ rig, fed by the main one.
 *
 * Main owns the audio graph and the Spotify session, so the Stage owns
 * neither. What it gets is a MessagePort pair: one end goes to each renderer
 * and audio features flow straight between them, never through this process.
 * This module only introduces the two windows to each other.
 *
 * The pair is re-made on EVERY load of either window. A MessagePort dies with
 * the page that holds it, so a main-window reload (the logo button, a dev
 * HMR full reload, a renderer crash) leaves the Stage holding a port to
 * nothing. It reads as a frozen show, not an error, and nothing would ever
 * relink it.
 */

import { BrowserWindow, MessageChannelMain, ipcMain, screen, type WebContents } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { setThrottleHold } from './throttleHolds';

// ── Constants ──────────────────────────────────────────────────────────────

const DEFAULT_WIDTH_PX = 1280;
const DEFAULT_HEIGHT_PX = 800;
const MIN_WIDTH_PX = 960;
const MIN_HEIGHT_PX = 600;
const BOUNDS_FILE = 'stage-window.json';

type Bounds = { x: number; y: number; width: number; height: number };

// ── State ──────────────────────────────────────────────────────────────────

let getMain: () => BrowserWindow | null = () => null;
let userDataDir = '';
let stage: BrowserWindow | null = null;
// The webContents that holds the throttle, captured at open: by the time the
// Stage closes, getMain() may be a different window.
let heldMain: WebContents | null = null;
let pair: { a: Electron.MessagePortMain; b: Electron.MessagePortMain } | null = null;
// Hooked once per webContents. A main window is created again on macOS
// "activate" after the last one closed; a bare listener per call would stack.
const hooked = new WeakSet<WebContents>();

// ── Bounds ─────────────────────────────────────────────────────────────────

function intersects(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function readSavedBounds(): Bounds | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(userDataDir, BOUNDS_FILE), 'utf8')) as Partial<Bounds>;
    const { x, y, width, height } = raw;
    if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    const b = { x, y, width, height } as Bounds;
    // A display that was unplugged since: the window would open where nobody
    // can reach it, and macOS does not always pull it back.
    return screen.getAllDisplays().some((d) => intersects(b, d.workArea)) ? b : null;
  } catch {
    return null;
  }
}

function defaultBounds(): Bounds {
  const main = getMain();
  const display = main && !main.isDestroyed()
    ? screen.getDisplayMatching(main.getBounds())
    : screen.getPrimaryDisplay();
  const wa = display.workArea;
  return {
    x: Math.round(wa.x + (wa.width - DEFAULT_WIDTH_PX) / 2),
    y: Math.round(wa.y + (wa.height - DEFAULT_HEIGHT_PX) / 2),
    width: DEFAULT_WIDTH_PX,
    height: DEFAULT_HEIGHT_PX,
  };
}

function saveBounds(b: Bounds): void {
  try {
    fs.writeFileSync(path.join(userDataDir, BOUNDS_FILE), JSON.stringify(b));
  } catch {
    // Losing the window's position is not worth an error dialog.
  }
}

// ── Linking ────────────────────────────────────────────────────────────────

function closePair(): void {
  if (pair === null) return;
  pair.a.close();
  pair.b.close();
  pair = null;
}

function link(): void {
  const main = getMain();
  if (!main || main.isDestroyed() || !stage || stage.isDestroyed()) return;
  closePair();
  const { port1, port2 } = new MessageChannelMain();
  pair = { a: port1, b: port2 };
  main.webContents.postMessage('stage:port', null, [port1]);
  stage.webContents.postMessage('stage:port', null, [port2]);
}

function hookMain(): void {
  const main = getMain();
  if (!main || main.isDestroyed() || hooked.has(main.webContents)) return;
  hooked.add(main.webContents);
  main.webContents.on('did-finish-load', link);
}

// ── Lifecycle ──────────────────────────────────────────────────────────────

export function openStageWindow(): void {
  if (stage && !stage.isDestroyed()) {
    if (stage.isMinimized()) stage.restore();
    stage.focus();
    return;
  }
  hookMain();
  const bounds = readSavedBounds() ?? defaultBounds();
  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH_PX,
    minHeight: MIN_HEIGHT_PX,
    title: 'Stage',
    backgroundColor: '#05070b',
    // Shown on ready-to-show: a window shown at creation paints white first.
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  stage = win;

  // The main window's feed timers must not slow to 1 Hz when it is covered by
  // the very Stage it is feeding.
  const main = getMain();
  if (main && !main.isDestroyed()) {
    heldMain = main.webContents;
    setThrottleHold(heldMain, 'stage', true);
  }

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // A file or link dropped on the Stage navigates it away, and a remote page
  // there would run with the full preload api. Only a reload of its own page
  // goes through: Electron 33 emits will-navigate for location.reload() too
  // (measured), and the error panel's Reload and Vite's full reload use it.
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault();
  });
  win.webContents.on('did-finish-load', link);

  win.on('close', () => {
    // Normal bounds: closed in Output mode, getBounds is the whole screen, and
    // the next open would be a screen-sized window that is not fullscreen.
    if (!win.isDestroyed()) saveBounds(win.getNormalBounds());
  });
  win.on('closed', () => {
    if (stage === win) stage = null;
    closePair();
    const held = heldMain;
    heldMain = null;
    if (held && !held.isDestroyed()) {
      held.send('stage:closed');
      setThrottleHold(held, 'stage', false);
    }
  });

  const url = process.env.VITE_DEV_SERVER_URL;
  if (url) void win.loadURL(new URL('stage.html', url).href);
  else void win.loadFile(path.join(__dirname, '../dist/stage.html'));
}

export function initStageWindow(main: () => BrowserWindow | null, userData: string): void {
  getMain = main;
  userDataDir = userData;
  ipcMain.handle('stage:open', () => {
    openStageWindow();
  });
  hookMain();
}
