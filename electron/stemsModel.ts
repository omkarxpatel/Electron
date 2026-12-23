/**
 * One-time download of the htdemucs Core ML model, 287 MB, into userData.
 *
 * Node built-ins only, no `electron` import: `npm run check:stems` part E runs
 * this under plain node against a local server. The caller hands in `fetch`
 * (net.fetch in the app), which is also what lets the check count requests.
 *
 * Same rule as updateInstaller.ts: a download that fails its check is
 * discarded and never unpacked. Every way out of this function that is not
 * success leaves neither the part file nor a half-built model dir behind, so
 * the next call starts from nothing instead of resuming something unverified.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Mirror of the Hugging Face file below, at a pinned commit. We host our own
 *  copy so a removed or moved upstream file cannot break first use. */
export const MODEL_URL =
  'https://github.com/omkarxpatel/Electron/releases/download/models-htdemucs-1/htdemucs.mlpackage.zip';
export const MODEL_SOURCE_URL =
  'https://huggingface.co/slaughters85j/htdemucs-coreml/resolve/a914c0702e346a969b1099991f93b3fceb1d38fd/htdemucs.mlpackage.zip';
export const MODEL_SHA256 = '753276a6bfe2013cf3b03ab33fd038cb6138e0d933ce985724d7cf385df66a98';
export const MODEL_BYTES = 287214824;

const MARKER_NAME = 'htdemucs.sha256';
/** A 287 MB download reads in thousands of chunks; the UI needs a few a second. */
const PROGRESS_INTERVAL_MS = 250;

export interface EnsureStemsModelOptions {
  dir: string;
  url: string;
  sha256: string;
  bytes: number;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  onProgress: (receivedBytes: number, totalBytes: number) => void;
}

async function isInstalled(dir: string, sha256: string): Promise<boolean> {
  try {
    const marker = (await readFile(path.join(dir, MARKER_NAME), 'utf8')).trim();
    return marker === sha256 && (existsSync(path.join(dir, 'htdemucs.mlmodelc')) || existsSync(path.join(dir, 'htdemucs.mlpackage')));
  } catch {
    return false;
  }
}

function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  return new DOMException('The model download was aborted', 'AbortError');
}

export async function ensureStemsModel(o: EnsureStemsModelOptions): Promise<void> {
  if (await isInstalled(o.dir, o.sha256)) return;

  const part = `${o.dir}.zip.part`;
  const partial = `${o.dir}.partial`;
  await mkdir(path.dirname(o.dir), { recursive: true });
  try {
    const response = await o.fetchImpl(o.url, { signal: o.signal });
    if (!response.ok || !response.body) throw new Error(`the model server answered ${response.status}`);

    const hash = createHash('sha256');
    const file = await open(part, 'w');
    let received = 0;
    try {
      const reader = response.body.getReader();
      let lastProgressMs = -Infinity;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        await file.write(value);
        received += value.byteLength;
        const now = Date.now();
        if (now - lastProgressMs >= PROGRESS_INTERVAL_MS) {
          lastProgressMs = now;
          o.onProgress(received, o.bytes);
        }
      }
    } finally {
      await file.close();
    }
    if (o.signal.aborted) throw abortError(o.signal);
    if (received !== o.bytes) throw new Error(`the model download was ${received} bytes, expected ${o.bytes}`);
    if (hash.digest('hex') !== o.sha256) throw new Error('the model download failed its checksum');
    // The last tick is skipped by the throttle more often than not.
    o.onProgress(received, o.bytes);

    // ditto, not unzip: a .mlpackage holds symlinks that plain unzip breaks.
    await rm(partial, { recursive: true, force: true });
    await execFileAsync('/usr/bin/ditto', ['-x', '-k', part, partial]);
    await rm(o.dir, { recursive: true, force: true });
    await rename(partial, o.dir);
    await writeFile(path.join(o.dir, MARKER_NAME), o.sha256);
    await rm(part, { force: true });
  } catch (err) {
    await rm(part, { force: true });
    await rm(partial, { recursive: true, force: true });
    if (o.signal.aborted) throw abortError(o.signal);
    throw err;
  }
}
