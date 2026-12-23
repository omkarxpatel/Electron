/**
 * Supervises `avstems`, the helper that separates live audio into drums, bass,
 * other and vocals. build/helpers/avstems.swift explains the helper's side;
 * electron/stemsFrames.ts is the wire format.
 *
 * One helper, held on behalf of one renderer, the same shape as the capture
 * tap hold in main.ts. A renderer crash or a reload restarts the page with no
 * memory of the helper, and a reload runs no React cleanup, so the page's own
 * teardown never runs on that path. Without the hold, every reload would leave
 * a helper running a Neural Engine model against a pipe nobody writes to.
 * Every release funnels through teardown().
 *
 * Rules, as in captureTap.ts:
 *   - stdio is ['pipe', 'pipe', 'ignore'] and we listen for 'close', not
 *     'exit': 'close' waits for stdout to end, so every frame is in.
 *   - Stop with SIGTERM, never SIGKILL. No restart on an unexpected exit; the
 *     renderer sees `failed` and decides.
 *
 * Only `import type` from electron: check:stems part E bundles this file and
 * runs it in a real Electron main.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import type { WebContents } from 'electron';
import { encodeAudio, encodeReset, FrameError, FrameReader, type StemsFrame, type StemsStatus } from './stemsFrames';

export type StemsHelperState =
  | { kind: 'idle' }
  | { kind: 'downloading'; receivedBytes: number; totalBytes: number }
  | { kind: 'starting' }
  | { kind: 'ready'; warmupMs: number[] }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'failed'; message: string };

export interface StemsSupervisorDeps {
  helperPath: string;
  helperArgs: string[];
  ensureModel(signal: AbortSignal, onProgress: (receivedBytes: number, totalBytes: number) => void): Promise<void>;
}

export interface StemsSupervisor {
  open(owner: WebContents): void;
  close(owner: WebContents): void;
  reset(owner: WebContents, sampleRate: number, generation: number): void;
  pushAudio(owner: WebContents, startFrame: number, interleaved: Float32Array): void;
  getState(): StemsHelperState;
  helperPid(): number | null;
  stopAll(): void;
}

type Navigation = { isMainFrame: boolean; isSameDocument: boolean };

interface Session {
  owner: WebContents;
  abort: AbortController;
  child: ChildProcess | null;
  /** Set when we asked for the exit, so 'close' is not read as a crash. */
  stopRequested: boolean;
  onGone: () => void;
  onNavigate: (details: Navigation) => void;
}

const FAILED_UNEXPECTED = 'Separation stopped unexpectedly';

export function createStemsSupervisor(deps: StemsSupervisorDeps): StemsSupervisor {
  let state: StemsHelperState = { kind: 'idle' };
  let session: Session | null = null;
  /** The helper a teardown has signalled and not yet seen close. A new open
   *  waits on it, so two models are never loaded at once. */
  let exiting: Promise<void> = Promise.resolve();

  function send(owner: WebContents, channel: string, ...args: unknown[]): void {
    // A destroyed owner has no frame to send to; touching it throws.
    if (!owner.isDestroyed()) owner.send(channel, ...args);
  }

  function setState(next: StemsHelperState): void {
    state = next;
    if (session) send(session.owner, 'stems:state', next);
  }

  /** The one way a session ends. Idempotent: the owner's `destroyed` and a
   *  navigation can both arrive. */
  function teardown(s: Session): void {
    if (session !== s) return;
    session = null;
    const { owner } = s;
    if (!owner.isDestroyed()) {
      owner.removeListener('destroyed', s.onGone);
      owner.removeListener('render-process-gone', s.onGone);
      owner.removeListener('did-start-navigation', s.onNavigate);
    }
    s.abort.abort();
    s.stopRequested = true;
    const child = s.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      exiting = Promise.all([exiting, new Promise<void>((resolve) => child.once('close', () => resolve()))]).then(() => {});
      child.kill('SIGTERM');
    }
    state = { kind: 'idle' };
    send(owner, 'stems:state', state);
  }

  function fail(s: Session, next: StemsHelperState): void {
    if (session !== s) return;
    setState(next);
  }

  function onStatus(status: StemsStatus): void {
    if ('ready' in status) {
      setState({ kind: 'ready', warmupMs: status.warmupMs });
    } else if ('error' in status) {
      if (status.error === 'unsupported-arch') setState({ kind: 'unsupported', reason: 'Stems needs a Mac with Apple silicon' });
      else if (status.error === 'unsupported-os') setState({ kind: 'unsupported', reason: 'Stems needs macOS 15 or later' });
      else if (status.error === 'model') setState({ kind: 'failed', message: 'The separation model could not be loaded' });
      else setState({ kind: 'failed', message: `Separation stopped: ${status.message}` });
    }
    // Window timings are for the check scripts; nothing on screen shows them.
  }

  function onFrame(s: Session, frame: StemsFrame): void {
    if (frame.kind === 'stems') {
      send(s.owner, 'stems:stems', frame.generation, frame.startFrame, frame.frames, frame.planar);
    } else {
      onStatus(frame.status);
    }
  }

  function spawnHelper(s: Session): void {
    const child = spawn(deps.helperPath, deps.helperArgs, { stdio: ['pipe', 'pipe', 'ignore'] });
    s.child = child;
    // The helper closing its end is routine at exit.
    child.stdin?.on('error', () => {});
    const reader = new FrameReader();
    let corrupt = false;
    child.stdout?.on('data', (chunk: Buffer) => {
      if (corrupt || session !== s) return;
      try {
        for (const frame of reader.push(chunk)) onFrame(s, frame);
      } catch (err) {
        if (!(err instanceof FrameError)) throw err;
        // Past a lost frame boundary nothing the helper says can be trusted.
        corrupt = true;
        setState({ kind: 'failed', message: `Separation stopped: ${err.message}` });
        s.stopRequested = true;
        child.kill('SIGTERM');
      }
    });
    // Spawn failures arrive here, and 'close' may or may not follow.
    child.on('error', () => fail(s, { kind: 'failed', message: FAILED_UNEXPECTED }));
    child.on('close', () => {
      if (session !== s) return;
      s.child = null;
      if (s.stopRequested) return;
      // An exit after the helper said why (unsupported, model, protocol)
      // keeps that reason; only a silent exit is "unexpected". A partial
      // frame left in the reader is dropped with it: SIGTERM can cut a write.
      if (state.kind !== 'failed' && state.kind !== 'unsupported') setState({ kind: 'failed', message: FAILED_UNEXPECTED });
    });
  }

  async function run(s: Session): Promise<void> {
    try {
      await deps.ensureModel(s.abort.signal, (receivedBytes, totalBytes) => {
        if (session === s) setState({ kind: 'downloading', receivedBytes, totalBytes });
      });
    } catch {
      // An abort from close() has already put the state back to idle.
      fail(s, { kind: 'failed', message: 'Could not download the separation model' });
      return;
    }
    if (session !== s) return;
    setState({ kind: 'starting' });
    await exiting;
    if (session !== s) return;
    spawnHelper(s);
  }

  return {
    open(owner) {
      if (session !== null) {
        if (session.owner === owner) {
          // The same owner again leaves everything alone, so listeners never stack.
          send(owner, 'stems:state', state);
          return;
        }
        // Another live page owns it. Stop its helper before taking over, so
        // one helper is never adopted by a page that did not start it.
        teardown(session);
      }
      const abort = new AbortController();
      const s: Session = {
        owner,
        abort,
        child: null,
        stopRequested: false,
        onGone: () => teardown(s),
        onNavigate: (details) => {
          if (details.isMainFrame && !details.isSameDocument) teardown(s);
        },
      };
      session = s;
      owner.on('destroyed', s.onGone);
      owner.on('render-process-gone', s.onGone);
      owner.on('did-start-navigation', s.onNavigate);
      setState({ kind: 'starting' });
      void run(s);
    },

    close(owner) {
      if (session !== null && session.owner === owner) teardown(session);
    },

    reset(owner, sampleRate, generation) {
      const stdin = session?.owner === owner ? session.child?.stdin : null;
      if (stdin && !stdin.destroyed) stdin.write(encodeReset(sampleRate, generation));
    },

    pushAudio(owner, startFrame, interleaved) {
      const stdin = session?.owner === owner ? session.child?.stdin : null;
      if (stdin && !stdin.destroyed) stdin.write(encodeAudio(startFrame, interleaved));
    },

    getState: () => state,

    helperPid: () => session?.child?.pid ?? null,

    stopAll() {
      if (session !== null) teardown(session);
    },
  };
}
