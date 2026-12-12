/**
 * Supervises `avtap`, the helper that owns a Core Audio process tap.
 *
 * This is the main-process half of the one feature that can silence the whole
 * machine. A tap created muted keeps muting after its creator is gone and
 * survives switching output devices; on 2026-09-18 it read as hardware
 * failure. build/helpers/avtap.swift explains the helper's side. This file's
 * job is to make sure the helper is never left holding a tap without someone
 * who knows about it.
 *
 * Rules, each learned or measured:
 *   - The crash record goes to disk BEFORE the helper is spawned, and is
 *     deleted only when the helper exits 0, which it does only after reading
 *     the tap list back and confirming the tap is gone. Same ordering as
 *     deviceVolume.ts: a record written after the fact is no record at all if
 *     we die in between.
 *   - Never SIGKILL the helper. It tears down on SIGTERM; SIGKILL is the one
 *     signal that orphans a live tap.
 *   - A dead helper is a cleanup obligation, not an audio emergency. A leaked
 *     tap keeps capturing (measured), so nothing here assumes audio stopped.
 *   - No restart on unexpected exit. The renderer owns mechanism selection and
 *     falls back when it sees `failed`.
 */

import { app } from 'electron';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { helperPath } from './deviceVolume';

const RECORD_FILE_NAME = 'capture-tap-record.json';

/** Bundle id the helper keeps out of the tap so our own playback is not
 *  captured back into it, which is a feedback loop. Must match build.appId. */
const OWN_BUNDLE_PREFIX = 'com.omkar.audiovisualizer';

/** How long stop() waits for a SIGTERMed helper to finish its teardown. The
 *  helper polls up to 500 ms to confirm a destroy. Past this we stop waiting,
 *  and we still do not escalate: the helper is also torn down by stdin EOF
 *  when we exit. */
const STOP_WAIT_MS = 3000;

/** Budget for the startup sweep. It blocks the main thread, so this is how
 *  long a wedged helper can stall launch. */
const SWEEP_TIMEOUT_MS = 5000;

export type TapState =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'ready'; aggregateUid: string }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'denied' }
  | { kind: 'failed'; message: string };

interface TapRecord {
  /** Our pid. The helper's own pid is not known until after the spawn, and
   *  the record has to exist before it. */
  ownerPid: number;
  helperPid: number | null;
  /** The helper names its tap "AV Capture <helper pid>". */
  tapName: string | null;
  startedAt: string;
}

interface HelperLine {
  kind?: string;
  aggregateUid?: string;
  /** Stable discriminator. The message is prose and is never matched. */
  code?: string;
  message?: string;
}

let state: TapState = { kind: 'idle' };
let listener: ((state: TapState) => void) | null = null;
let helper: ChildProcess | null = null;
let stopRequested = false;
let exited: Promise<void> | null = null;

function setState(next: TapState): void {
  state = next;
  listener?.(next);
}

export function onCaptureTapChange(handler: (state: TapState) => void): void {
  listener = handler;
}

// ── Crash record ─────────────────────────────────────────────────────

function recordPath(): string {
  return path.join(app.getPath('userData'), RECORD_FILE_NAME);
}

/** Temp file, fsync, rename. A plain write can leave a zero-byte file if the
 *  machine goes down mid-write, and an unreadable record looks like "nothing
 *  was ever created". Throws on failure, deliberately: start() refuses to
 *  spawn without a record on disk. */
function writeRecord(record: TapRecord): void {
  const target = recordPath();
  const temp = `${target}.tmp`;
  const fd = openSync(temp, 'w');
  try {
    writeFileSync(fd, JSON.stringify(record, null, 2), 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, target);
}

function clearRecord(): void {
  try {
    if (existsSync(recordPath())) unlinkSync(recordPath());
  } catch {
    /* A record we cannot delete just triggers one more harmless sweep next
     * launch, which is the safe direction to fail in. */
  }
}

// ── Startup sweep ────────────────────────────────────────────────────

/** Whether `pid` names a running process. EPERM means it exists and is
 *  someone else's, which is alive for this purpose. */
function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Destroys taps and aggregates a previous run left behind. Call once at
 *  launch before any window exists; this covers "the app crashed and the user
 *  reopened it".
 *
 *  Two steps, because the helper's ordinary sweep proves a tap is stray by its
 *  embedded pid being dead, and macOS pids wrap at 99999. A leaked tap whose
 *  pid has since been reused by any live process is skipped by that sweep
 *  forever, and in production the tap is muted: a silent Mac with no automatic
 *  way out. So the crash record is READ, like restoreStalePin() reads its
 *  record: when its owner is neither this process nor alive, the recorded tap
 *  is destroyed by name regardless of the helper pid's liveness. Proof from
 *  disk that the tap belonged to a run of ours that did not shut down stands
 *  in for proof that the pid is dead.
 *
 *  The trade being made: a second instance under --user-data-dir whose helper
 *  happened to hold that exact reused pid loses its live tap. That costs a
 *  developer one restarted capture; not fixing it costs a user a permanently
 *  silent Mac. The ordinary sweep keeps its liveness rule, so a live sibling's
 *  tap is still safe from it.
 *
 *  The record is deleted only when both steps succeed. If the helper is
 *  missing or either step fails, the record stays and the next launch tries
 *  again. */
export function sweepStaleTaps(): void {
  if (process.platform !== 'darwin') return;
  const helperBin = helperPath('avtap');
  const run = (args: string[]): string => execFileSync(helperBin, args, {
    encoding: 'utf8',
    timeout: SWEEP_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

  let prior: Partial<TapRecord> | null = null;
  if (existsSync(recordPath())) {
    try {
      prior = JSON.parse(readFileSync(recordPath(), 'utf8')) as Partial<TapRecord>;
    } catch {
      /* Unreadable record: the ordinary sweep below is all there is to do. */
    }
  }

  try {
    if (
      prior &&
      typeof prior.tapName === 'string' &&
      typeof prior.ownerPid === 'number' &&
      prior.ownerPid !== process.pid &&
      !pidIsAlive(prior.ownerPid)
    ) {
      console.warn('[captureTap] previous run left a tap record; destroying its tap by name', prior);
      run(['destroy', prior.tapName]);
    }
    run(['sweep']);
  } catch (err) {
    console.warn('[captureTap] startup sweep failed; keeping the crash record:', (err as Error).message);
    return;
  }
  clearRecord();
}

// ── Supervision ──────────────────────────────────────────────────────

export function getCaptureTapState(): TapState {
  return state;
}

export async function startCaptureTap(opts: { muted: boolean }): Promise<TapState> {
  if (process.platform !== 'darwin') {
    setState({ kind: 'unsupported', reason: 'process taps are macOS only' });
    return state;
  }
  // A helper that is being stopped has to finish first: two live helpers
  // would be two taps. A loop, not an if: two callers can both be waiting on
  // the same exit, and the one that resumes second must see the first's new
  // helper and return, not spawn over it and orphan it from supervision.
  // Nothing below awaits before the spawn, so the check stays true.
  while (helper) {
    if (stopRequested && exited) await exited;
    // Reported as a failure rather than as this helper's state, and without
    // touching that state. A caller handed someone else's `starting` or
    // `ready` would believe it owns the tap, and later hand back a tap that
    // belongs to whoever did start it — stopping a capture that is live.
    // The caller falls back instead, which is the honest answer: it has no
    // tap of its own.
    else return { kind: 'failed', message: 'another caller already holds the capture tap' };
  }

  // Before the helper exists. Without a record on disk there is nothing to
  // recover from if we die mid-start, so failing to write one refuses the
  // start rather than carrying on unprotected.
  try {
    writeRecord({ ownerPid: process.pid, helperPid: null, tapName: null, startedAt: new Date().toISOString() });
  } catch (err) {
    setState({ kind: 'failed', message: `could not write the crash record: ${(err as Error).message}` });
    return state;
  }

  setState({ kind: 'starting' });
  stopRequested = false;

  // stdin MUST be a pipe. The helper tears its tap down when stdin reaches
  // EOF, which is what stops an orphan if we are SIGKILLed. With 'ignore'
  // stdin is /dev/null, the helper's guard correctly declines to install the
  // watcher, and that whole protection layer silently does nothing.
  // check:tap spawns the helper itself, so it cannot catch this mistake.
  const child = spawn(
    helperPath('avtap'),
    ['run', opts.muted ? '--mute' : '--no-mute', '--exclude-prefix', OWN_BUNDLE_PREFIX],
    { stdio: ['pipe', 'pipe', 'ignore'] },
  );
  helper = child;
  child.stdin?.on('error', () => {
    /* The helper closing its end is routine at exit. */
  });

  let settle: () => void = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  exited = new Promise<void>((resolve) => child.once('close', () => resolve()));

  if (typeof child.pid === 'number') {
    try {
      writeRecord({
        ownerPid: process.pid,
        helperPid: child.pid,
        tapName: `AV Capture ${child.pid}`,
        startedAt: new Date().toISOString(),
      });
    } catch {
      /* The pid-less record is already on disk, and the sweep does not need
       * the pid: it matches by name prefix and a dead owner. */
    }
  }

  let buffer = '';
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (helper === child) {
        handleLine(line);
        if (state.kind !== 'starting') settle();
      }
      newline = buffer.indexOf('\n');
    }
  });

  child.on('error', (err) => {
    if (helper !== child) return;
    helper = null;
    // Never spawned, so no tap exists and the record has nothing to guard.
    if (child.pid === undefined) clearRecord();
    setState({ kind: 'failed', message: err.message });
    settle();
  });

  // 'close', not 'exit': 'exit' can fire before stdout has drained, and the
  // helper's last line (a permission refusal) would then arrive after the
  // state had already been decided as a generic failure.
  child.on('close', (code, signal) => {
    // Exit 0 means the helper read the tap list back and the tap was gone.
    // Anything else, including death by signal, could mean a tap survived,
    // so the record stays for the next launch's sweep.
    if (code === 0) clearRecord();
    else sweepAfterDeadHelper();
    if (helper !== child) return;
    helper = null;
    if (stopRequested) {
      setState({ kind: 'idle' });
    } else if (state.kind === 'starting' || state.kind === 'ready') {
      // No restart: the renderer owns mechanism selection and falls back.
      // Audio did not stop when the helper did. The cleanup obligation is
      // met by sweepAfterDeadHelper() on a non-zero exit, not by this state.
      setState({
        kind: 'failed',
        message: `the capture helper exited unexpectedly (${signal ?? `code ${code}`})`,
      });
    }
    settle();
  });

  await settled;
  return state;
}

/** The helper died without confirming its teardown, so a tap may be live,
 *  and in production it is a MUTED one: the machine stays silent until it is
 *  destroyed. Waiting for the next launch would leave it that way for the
 *  rest of the session. The owner is dead now, so the helper's dead-pid rule
 *  will destroy the tap rather than skip it. The record is cleared only if
 *  the sweep succeeded and no newer helper has taken the record over. */
function sweepAfterDeadHelper(): void {
  execFile(helperPath('avtap'), ['sweep'], { timeout: SWEEP_TIMEOUT_MS }, (err) => {
    if (err) {
      console.warn('[captureTap] sweep after a dead helper failed; keeping the record:', err.message);
      return;
    }
    if (!helper) clearRecord();
  });
}

function handleLine(raw: string): void {
  let line: HelperLine;
  try {
    line = JSON.parse(raw) as HelperLine;
  } catch {
    return;
  }
  if (line.kind === 'ready' && typeof line.aggregateUid === 'string') {
    setState({ kind: 'ready', aggregateUid: line.aggregateUid });
  } else if (line.kind === 'error') {
    const message = typeof line.message === 'string' ? line.message : 'the capture helper reported an error';
    if (line.code === 'permission') {
      setState({ kind: 'denied' });
    } else if (line.code === 'unsupported-os') {
      // Not a permission problem and not a fault: the OS is too old, and the
      // renderer falls back to the path that works everywhere.
      setState({ kind: 'unsupported', reason: message });
    } else {
      setState({ kind: 'failed', message });
    }
  }
  // `swept` and anything unrecognised carry nothing the renderer needs.
}

/** SIGTERM and wait for the helper's teardown. Never SIGKILL, and never
 *  escalate when the wait runs out: a killed helper cannot destroy its tap. */
export async function stopCaptureTap(): Promise<void> {
  const child = helper;
  if (!child) return;
  stopRequested = true;
  child.kill('SIGTERM');
  if (exited) {
    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, STOP_WAIT_MS))]);
  }
}

/** For before-quit, which cannot await. SIGTERM starts the teardown, and our
 *  own exit closes the helper's stdin, which starts it again if the signal
 *  was somehow missed. */
export function stopCaptureTapOnQuit(): void {
  const child = helper;
  if (!child) return;
  stopRequested = true;
  child.kill('SIGTERM');
}
