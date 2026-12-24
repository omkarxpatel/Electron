/**
 * The frame protocol between main and `avstems`, see build/helpers/avstems.swift.
 *
 * Frames are [u8 type][u32 payload length][payload], little-endian, which is
 * also the byte order of a Float32Array on both Apple architectures. This
 * module must stay import-free: `npm run check:stems` part A compiles it
 * standalone and runs it under plain node, which cannot resolve an
 * extensionless relative import. `import type` is fine.
 */

export const FRAME_AUDIO = 0x01;
export const FRAME_RESET = 0x02;
export const FRAME_STEMS = 0x81;
export const FRAME_STATUS = 0x82;
export const FRAME_HEADER_BYTES = 5;

/** The largest legitimate frame is one 2 s hop of 8 float planes at Web
 *  Audio's maximum context rate of 768 kHz: 16 + 32 x 1,536,000 bytes, about
 *  49.2 MB. 64 MiB leaves headroom and still refuses a corrupt length, which
 *  would otherwise allocate up to 4 GiB before anything noticed. The helper's
 *  output has no cap of its own, so this one must not undercut a real rate:
 *  at 16 MiB, any context above about 262 kHz (BlackHole and DXD DACs offer
 *  352.8 to 768 kHz) would have been read as a lost frame boundary. */
export const MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

/** Bytes of STEMS payload before the floats: u32 generation, f64 startFrame, u32 frames. */
const STEMS_PREFIX_BYTES = 16;
/** Four stems, each L then R, as float32. */
const STEMS_BYTES_PER_FRAME = 4 * 2 * 4;

export type StemsStatus =
  | { ready: true; warmupMs: number[] }
  | { window: number; ms: number }
  | { error: string; message: string };

export type StemsFrame =
  | { kind: 'stems'; generation: number; startFrame: number; frames: number; planar: Float32Array }
  | { kind: 'status'; status: StemsStatus };

/** The stream from the helper cannot be decoded. The supervisor stops the
 *  helper on this: nothing after a lost frame boundary can be trusted. */
export class FrameError extends Error {}

function header(type: number, payloadBytes: number): Uint8Array {
  const frame = new Uint8Array(FRAME_HEADER_BYTES + payloadBytes);
  frame[0] = type;
  new DataView(frame.buffer).setUint32(1, payloadBytes, true);
  return frame;
}

export function encodeReset(sampleRate: number, generation: number): Uint8Array {
  const frame = header(FRAME_RESET, 12);
  const view = new DataView(frame.buffer);
  view.setFloat64(FRAME_HEADER_BYTES, sampleRate, true);
  view.setUint32(FRAME_HEADER_BYTES + 8, generation, true);
  return frame;
}

export function encodeAudio(startFrame: number, interleaved: Float32Array): Uint8Array {
  const frame = header(FRAME_AUDIO, 8 + interleaved.byteLength);
  new DataView(frame.buffer).setFloat64(FRAME_HEADER_BYTES, startFrame, true);
  // Through a byte view: the floats' own byteOffset need not be 4-aligned
  // in the destination, and a Float32Array there would throw.
  frame.set(new Uint8Array(interleaved.buffer, interleaved.byteOffset, interleaved.byteLength), FRAME_HEADER_BYTES + 8);
  return frame;
}

function decode(type: number, body: Uint8Array): StemsFrame {
  if (type === FRAME_STEMS) {
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const frames = body.byteLength >= STEMS_PREFIX_BYTES ? view.getUint32(12, true) : -1;
    if (body.byteLength !== STEMS_PREFIX_BYTES + frames * STEMS_BYTES_PER_FRAME) {
      throw new FrameError(`a STEMS payload of ${body.byteLength} bytes`);
    }
    // Copied into a fresh buffer: a chunk's byteOffset need not be 4-aligned,
    // and a Float32Array view over it would throw.
    const planar = new Float32Array(frames * 8);
    new Uint8Array(planar.buffer).set(body.subarray(STEMS_PREFIX_BYTES));
    return { kind: 'stems', generation: view.getUint32(0, true), startFrame: view.getFloat64(4, true), frames, planar };
  }
  if (type === FRAME_STATUS) {
    let status: StemsStatus;
    try {
      status = JSON.parse(new TextDecoder().decode(body)) as StemsStatus;
    } catch {
      throw new FrameError('a STATUS that is not JSON');
    }
    return { kind: 'status', status };
  }
  throw new FrameError(`unknown frame type 0x${type.toString(16)}`);
}

/**
 * Reassembles frames from stdout chunks. A STEMS frame is about 2 MB and
 * arrives in 64 KB pipe reads, so each body is allocated once at its declared
 * size and filled in place: re-concatenating a growing buffer on every push
 * would copy O(n^2) bytes. A partial frame is held, never emitted and never an
 * error, because SIGTERM can land mid-write and cut the helper's last frame.
 */
export class FrameReader {
  private head = new Uint8Array(FRAME_HEADER_BYTES);
  private headFilled = 0;
  private type = 0;
  private body: Uint8Array | null = null;
  private bodyFilled = 0;

  push(chunk: Uint8Array): StemsFrame[] {
    const out: StemsFrame[] = [];
    let at = 0;
    while (at < chunk.byteLength) {
      if (this.body === null) {
        const take = Math.min(FRAME_HEADER_BYTES - this.headFilled, chunk.byteLength - at);
        this.head.set(chunk.subarray(at, at + take), this.headFilled);
        this.headFilled += take;
        at += take;
        if (this.headFilled < FRAME_HEADER_BYTES) break;
        const length = new DataView(this.head.buffer).getUint32(1, true);
        if (length > MAX_PAYLOAD_BYTES) throw new FrameError(`a frame declaring ${length} bytes`);
        this.type = this.head[0];
        this.headFilled = 0;
        this.body = new Uint8Array(length);
        this.bodyFilled = 0;
      }
      const take = Math.min(this.body.byteLength - this.bodyFilled, chunk.byteLength - at);
      this.body.set(chunk.subarray(at, at + take), this.bodyFilled);
      this.bodyFilled += take;
      at += take;
      if (this.bodyFilled === this.body.byteLength) {
        const body = this.body;
        this.body = null;
        out.push(decode(this.type, body));
      }
    }
    return out;
  }
}
