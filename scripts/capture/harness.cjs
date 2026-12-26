/*
 * Electron main process for `npm run capture`.
 *
 * Deliberately NOT the app's own main.ts. Two reasons: main.ts's
 * killStaleInstances() SIGTERMs every Electron under node_modules, which
 * would take down whatever dev instance the user has running; and the real
 * main process owns a tray, an updater and a single-instance lock that a
 * screenshot run has no business touching.
 *
 * So this is a minimal host that serves the same renderer, stubs the IPC the
 * preload expects, and captures windows with webContents.capturePage() —
 * which reads the window's own buffer and therefore needs no Screen
 * Recording permission and can never catch anything else on screen.
 */

const { app, BrowserWindow, ipcMain, MessageChannelMain, nativeImage, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const cfg = JSON.parse(process.argv[process.argv.length - 1]);
const { stageDir, preload, outDir, scenes, appVersion, tourEngine } = cfg;

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Scenes are captured one window at a time, so destroying a window leaves
// zero open — and Electron's DEFAULT window-all-closed behaviour is to quit.
// That killed the run between the last capture and writing its results: every
// PNG landed on disk and the caller was told nothing had been produced.
app.on('window-all-closed', () => {});

// ── IPC stubs ─────────────────────────────────────────────────────────────
// The preload runs before any window script and calls sendSync immediately,
// so this has to be registered before the first load, not on demand.
ipcMain.on('app:version', (e) => {
  e.returnValue = appVersion;
});
// The updater's preload also reads its state synchronously at startup.
ipcMain.on('update:get-state', (e) => {
  e.returnValue = { kind: 'idle' };
});
// Sink-volume pinning reads its state synchronously at startup too. A
// capture must never touch the real machine's audio devices, so this reports
// 'idle' and the pin notice stays out of every screenshot.
ipcMain.on('sink-volume:get-state', (e) => {
  e.returnValue = { kind: 'idle' };
});
// Window presence too. Focused, always: a capture window is never on screen,
// and anything else would pause the visuals it exists to photograph.
ipcMain.on('window:presence-get', (e) => {
  e.returnValue = { kind: 'focused' };
});
// Everything else: accept and return nothing. The renderer treats a rejected
// or empty bridge call as "feature unavailable" and renders its default,
// which for the quality tier is full quality — exactly what we want in a
// screenshot.
const INVOKE = [
  'device-profile:resolve', 'device-profile:set-tier', 'device-profile:decline-test',
  'device-profile:record-calibration', 'notch:get-enabled', 'notch:set-enabled',
  'login-item:get', 'login-item:set', 'shell:open-external', 'window:hide',
  'spotify-auth:listen', 'spotify-auth:cancel', 'system-audio:set-mute',
  'spotify-app:launch-hidden', 'update:check', 'update:state', 'update:install',
  'update:open-fallback', 'update:dismiss-version',
  // null here is the answer we want, not a fallback: it means "this app did
  // not just update itself", which keeps the post-update notice out of every
  // screenshot.
  'update:get-just-installed', 'update:acknowledge-installed',
  'sink-volume:pin', 'sink-volume:restore',
  // Never answered, so the capture adds nothing back: its synthesised input
  // never went through a volume slider in the first place.
  'capture-volume:watch',
  // The Core Audio tap. A capture runs on the shim's stream and must never
  // create a tap: unanswered, the renderer logged a failed stop on every
  // scene, which buried the errors that matter.
  'capture-tap:start', 'capture-tap:stop',
];
for (const ch of INVOKE) ipcMain.handle(ch, () => null);
// The automatic-update switch reads a boolean, and null would leave it in its
// "not loaded yet" state rather than rendering Off.
for (const ch of ['update:get-auto-install', 'update:set-auto-install']) {
  ipcMain.handle(ch, () => false);
}
for (const ch of ['tray:now-playing', 'notch:state', 'notch:command', 'update:set-activity']) {
  ipcMain.on(ch, () => {});
}

// ── Helpers ───────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Synchronous. console.log is buffered and app.quit() exits before the
 *  buffer flushes, which silently ate both the results and the reason a
 *  scene failed — the two things a capture run exists to tell you. */
const say = (msg) => process.stderr.write(`${msg}\n`);

function makeWindow(width, height, visible = false, offscreen = false, pageScale = 1, throttled = false, neverPainted = false) {
  // Video renders at 1x, and the only lever that works is zoom. Offscreen
  // frames come at the display's scale (2x on Retina: 37 MB a frame at
  // 1920x1200, which no copy loop keeps up with), and
  // force-device-scale-factor is ignored on macOS — measured, the switch read
  // back as set and the frames were still 3840x2400. So the window is sized
  // in DIPs to give exactly width x height pixels, and zoom undoes the
  // display's scale: the page sees a width x height viewport at
  // devicePixelRatio 1. `pageScale` enlarges the page within the same frame,
  // for the notch panel, which is small in a full-size video.
  const dsf = offscreen ? screen.getPrimaryDisplay().scaleFactor : 1;
  const zoom = offscreen ? pageScale / dsf : 1;
  const w = new BrowserWindow({
    width: Math.round(width / dsf),
    height: Math.round(height / dsf),
    // Clips need the window composited or captureStream() produces a track
    // that never delivers a frame. It used to be parked at x: -4000, which
    // macOS ignores: the window landed on the display at 0,32 and took focus
    // over whatever the user was doing. Composited but unseen is opacity 0,
    // unfocusable, click-through and shown inactive.
    show: false,
    // Windows that must be genuinely hidden to Chromium (see runStageScene).
    ...(neverPainted ? { paintWhenInitiallyHidden: false } : {}),
    // macOS clamps a window to the display unless told otherwise, and a
    // 1920x1200 scene on a 1512-wide laptop panel silently became 1512x950.
    enableLargerThanScreen: true,
    ...(visible ? { focusable: false, opacity: 0 } : {}),
    frame: false,
    backgroundColor: '#0a0a0a',
    webPreferences: {
      // Video scenes render off screen: no window ever exists on the
      // display, frames arrive as 'paint' events, and the rate is ours to set.
      offscreen,
      zoomFactor: zoom,
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // The window is never visible, and an occluded/hidden renderer has its
      // rAF clamped to zero — which would capture a frozen visualiser.
      // The stage scene is the one exception: it needs the main window to be
      // throttle-able, so that it is the hold, not this default, that keeps
      // its feed running while hidden.
      backgroundThrottling: throttled,
    },
  });
  if (visible) {
    w.setIgnoreMouseEvents(true);
    w.showInactive();
  }
  // Every scene plays real audio through the app's own graph, and with Live
  // on that graph ends at the speakers. Muting the webContents stops it at
  // the audio sink: the EQ, analysers, meters and visualiser all still run on
  // the signal, and nothing comes out of the machine. A capture used to play
  // its tone at 0.9 out of the default device, usually over the user's music.
  w.webContents.setAudioMuted(true);
  // CLAUDE.md and the demos workflow promise sessions this is safe to run
  // over someone's music. Refuse to go on rather than break that silently.
  if (!w.webContents.isAudioMuted()) throw new Error('webContents did not mute; refusing to play audio');
  // A blank capture is almost always a renderer exception, and without this
  // the run just reports "never became ready" with no cause.
  w.webContents.on('console-message', (_e, level, msg) => {
    if (level >= 2) say(`[capture] renderer: ${msg.slice(0, 300)}`);
  });
  w.webContents.on('did-fail-load', (_e, code, desc, url) =>
    say(`[capture] load failed ${code} ${desc} ${url}`));
  return w;
}

async function waitForApp(win, timeoutMs = 15000) {
  const started = Date.now();
  for (;;) {
    const ok = await win.webContents
      .executeJavaScript('!!(window.__cap && window.__cap.ready())')
      .catch(() => false);
    if (ok) return true;
    if (Date.now() - started > timeoutMs) return false;
    await sleep(200);
  }
}

/*
 * Clips are recorded INSIDE the renderer, off the visualiser's own canvas.
 *
 * The obvious approach — capturePage in a loop — cannot produce usable video.
 * Measured against the real app: 110 frames took 14.8s, i.e. 7 fps, because
 * each capture waits on a compositor that is already busy drawing. Encoding
 * 7 fps of samples at any higher rate is what made the first clip look
 * laggy: choppy from the sample rate, and sped up on top of it.
 *
 * canvas.captureStream() taps the canvas directly and runs in real time, so
 * six seconds of wall clock gives six seconds of smooth video. It works even
 * though the app transfers that canvas to a worker, which was the one thing
 * worth checking first.
 *
 * The trade-off is that it records the canvas and nothing else — no
 * surrounding chrome. For a visualiser clip that is the subject anyway.
 */
async function recordCanvas(win, scene) {
  const { seconds = 6, fps = 30, selector = 'canvas', bitrate = 2_600_000 } = scene.clip;
  const res = await win.webContents.executeJavaScript(`(async () => {
    // Largest canvas: the app also has the EQ curve and the wave strip, and
    // the visualiser is always the biggest of them.
    const c = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!c) throw new Error('no canvas matched ${selector}');
    const stream = c.captureStream(${fps});
    if (!stream.getVideoTracks().length) throw new Error('canvas stream has no video track');
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9' : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: ${bitrate} });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise((r) => (rec.onstop = r));
    rec.start();
    await new Promise((r) => setTimeout(r, ${seconds * 1000}));
    rec.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return { b64: btoa(bin), w: c.width, h: c.height };
  })()`);

  if (!res || !res.b64) throw new Error('recorder returned no data');
  const file = path.join(outDir, `${scene.name}.webm`);
  fs.writeFileSync(file, Buffer.from(res.b64, 'base64'));
  say(`[capture] ${scene.name}: ${seconds}s of ${res.w}x${res.h} canvas at ${fps} fps`);
  return { name: scene.name, file, width: res.w, height: res.h, bytes: fs.statSync(file).size };
}

/*
 * Full-window video: the visualiser AND the chrome around it, for the tour.
 *
 * An offscreen webContents hands over every frame it paints, including the
 * canvas the app transferred to a worker.
 * Frames arrive when something changed, not on a clock, so a 30 fps timer
 * writes whichever frame is newest: a still UI repeats its last frame rather
 * than stalling the video, and the output is constant-rate with wall-clock
 * timing. The raw BGRA goes straight into ffmpeg's stdin.
 *
 * `run` (optional) is started once the first frame has arrived and the
 * recording ends when it resolves, or after `seconds` if there is no `run`.
 */
async function recordWindow(win, scene, run) {
  const { seconds = 10, fps = 30, crf = 26, preset = 'slow' } = scene.video;
  const { spawn } = require('node:child_process');
  const file = path.join(outDir, `${scene.name}.mp4`);

  let latest = null;
  let arrived = 0;
  const onPaint = (_e, _dirty, image) => {
    latest = image;
    arrived++;
  };
  win.webContents.setFrameRate(fps);
  win.webContents.on('paint', onPaint);
  win.webContents.invalidate();
  const firstBy = Date.now() + 5000;
  while (!latest && Date.now() < firstBy) await sleep(20);
  if (!latest) {
    win.webContents.off('paint', onPaint);
    throw new Error('no frame arrived in 5 s');
  }
  // An offscreen frame's size is in pixels, which with the zoom in
  // makeWindow is the scene's own width x height.
  const { width: w, height: h } = latest.getSize();
  // libx264 with yuv420p needs even dimensions.
  const outW = Math.floor(w / 2) * 2;
  const outH = Math.floor(h / 2) * 2;

  // Two encodes. While recording, a fast near-lossless one that keeps up
  // with 30 fps on a busy machine; the small final file comes after. Encoding
  // the final file live was fine on an idle machine (1-2 repeated frames) and
  // repeated 1374 of 1613 with a few other apps busy: the slow preset fell
  // under 30 fps, the pipe backed up, and the writer fell behind the clock.
  const live = path.join(outDir, `${scene.name}.live.mkv`);
  const ff = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${w}x${h}`, '-r', String(fps), '-i', '-',
    '-vf', `crop=${outW}:${outH}:0:0`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', live,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ff.stderr.on('data', (d) => (ffErr += d));
  const ffDone = new Promise((r) => ff.on('close', r));

  let done = false;
  const runner = run ? run().finally(() => (done = true)) : sleep(seconds * 1000).then(() => (done = true));
  const t0 = Date.now();
  let written = 0;
  let dup = 0;
  while (!done) {
    const wait = t0 + (written * 1000) / fps - Date.now();
    if (wait > 0) await sleep(wait);
    // The frame index comes from the wall clock, not from a count of writes.
    // Counting writes is what the first version did: at 2880x1800 each copy
    // took longer than a frame, 6.9 s of real time became 117 frames, and the
    // video played 1.8x fast. Falling behind now repeats the frame instead,
    // so a slow tick costs smoothness and never timing.
    const target = Math.floor(((Date.now() - t0) * fps) / 1000) + 1;
    const buf = latest.toBitmap();
    // A resize mid-run would desync ffmpeg's frame size; drop such frames.
    if (buf.length !== w * h * 4) continue;
    for (let first = true; written < target; first = false) {
      if (!first) dup++;
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      written++;
    }
  }
  await runner;
  win.webContents.off('paint', onPaint);
  ff.stdin.end();
  const code = await ffDone;
  if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${ffErr.slice(0, 300)}`);
  const secs = (Date.now() - t0) / 1000;
  const fin = require('node:child_process').spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', live,
    ...(scene.video.width ? ['-vf', `scale=${scene.video.width}:-2:flags=lanczos`] : []),
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', file,
  ], { encoding: 'utf8' });
  fs.rmSync(live, { force: true });
  if (fin.status !== 0) throw new Error(`ffmpeg (final) exited ${fin.status}: ${String(fin.stderr).slice(0, 300)}`);
  say(`[capture] ${scene.name}: ${secs.toFixed(1)}s, ${written} frames written at ${fps} fps, ` +
      `${(arrived / secs).toFixed(0)} fps arrived from the compositor, ${dup} repeated to keep time, ${w}x${h}`);
  return { name: scene.name, file, width: outW, height: outH, bytes: fs.statSync(file).size };
}

/**
 * Puts the last frame of an earlier video behind a page, blurred and dimmed.
 * For the notch chapter: the panel is its own window with nothing behind it,
 * and on a black field it reads as a floating widget rather than something
 * hanging from the top of the screen over the app.
 */
async function setBackdrop(win, scene) {
  const { spawnSync } = require('node:child_process');
  const src = path.join(outDir, scene.backdropFrom);
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-sseof', '-0.4', '-i', src, '-frames:v', '1',
    '-vf', `scale=${scene.width}:${scene.height},boxblur=14:2,eq=brightness=-0.06`,
    '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '4', 'pipe:1',
  ], { maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout?.length) {
    say(`[capture] ${scene.name}: FAILED backdrop from ${scene.backdropFrom} — ${String(r.stderr).slice(0, 200)}`);
    return;
  }
  const url = `data:image/jpeg;base64,${r.stdout.toString('base64')}`;
  await win.webContents.executeJavaScript(
    `document.body.style.background = 'url(${url}) center / cover no-repeat'; true`);
}

/** Runs a scene's tour (scripts/demos/tour.mjs) through the in-page engine. */
async function playTour(win, scene) {
  await win.webContents.executeJavaScript(fs.readFileSync(tourEngine, 'utf8'));
  const act = (a) => win.webContents.executeJavaScript(`window.__tour.act(${JSON.stringify(a)})`);
  for (const chapter of scene.tour) {
    await act({ do: 'caption', text: chapter.caption, top: chapter.captionTop });
    for (const a of chapter.actions) {
      // `send` is the one action the page cannot do: the notch panel opens
      // when main tells it the pointer arrived, so the tour tells it too.
      if (a.do === 'send') {
        win.webContents.send(a.channel, a.payload);
        continue;
      }
      const r = await act(a).catch((e) => e.message);
      // A selector that stopped matching is the likely break after a UI
      // change, and it otherwise records as a chapter that silently does
      // nothing. Logged as FAILED so capture.mjs prints it.
      if (r !== true) say(`[capture] ${scene.name}: FAILED "${chapter.caption}" — ${r}`);
    }
  }
  await act({ do: 'caption', text: '' });
  await sleep(scene.tailMs ?? 600);
}

async function shoot(win, name, scale) {
  let img = await win.webContents.capturePage();
  if (scale && scale !== 1) {
    const s = img.getSize();
    img = img.resize({ width: Math.round(s.width * scale), quality: 'best' });
  }
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, img.toPNG());
  const { width, height } = img.getSize();
  return { name, file, width, height, bytes: fs.statSync(file).size };
}


// ── Stage scene ───────────────────────────────────────────────────────────
// The VJ Stage fed by the real app: index.html as the source, stage.html as
// the receiver, joined the way electron/stageWindow.ts joins them. That module
// cannot run here (electron/main.ts would kill the dev instance), so its few
// load-bearing lines are repeated below. Keep them in step with it.

const STAGE_SECTIONS = ['Intro', 'Groove', 'Build', 'Drop', 'Breakdown'];
// The onset tap returns no envelope until its 14 s history has filled
// (ONSET_HISTORY_SECONDS), so no tempo exists before then: measured, the first
// estimate lands at 14.5-15.2 s and the clock locks to 100.4 on the next feed
// message. At 12 s the HUD showed the beat clock's default 120 and every other
// assertion still passed, which read as a tempo that never arrived.
const STAGE_SOAK_MS = 20000;
// Well inside that warm-up: no tempo can exist yet, so the HUD must not show a
// number. It used to show the beat clock's 120 default here as if measured.
const STAGE_EARLY_MS = 5000;
// The demo mix is 100 BPM (scripts/demos/preset.mjs). Measured 100.4; no
// half/double reading appeared in 40 s, so the bound is not widened to octaves.
const STAGE_EXPECT_BPM = 100;
const STAGE_BPM_TOLERANCE = 2;
const STAGE_RATE_WINDOW_MS = 3000;
// A WIRING bound, not a performance one. The feed sends ~60 messages/s (spec
// D3) and a throttled window manages ~1.5/s (measured below), so anything
// over 20 proves the link is live and the window is not throttled, with more
// than 10x of margin over the throttled rate. Every check that uses it proves
// only that much. It was 45, which flaked under load on a busy machine
// without anything being wrong.
const STAGE_WIRED_RATE_PER_S = 20;
// Chromium gives a page that has just gone to the background a grace period
// before it throttles its timers.
const STAGE_THROTTLE_GRACE_MS = 12000;
// Under this with no hold means Chromium really throttled the window (~1/s).
const STAGE_COLLAPSED_RATE_PER_S = 10;
const STAGE_PROBE_JS = `new Promise((r) => {
  let n = 0; const t = setInterval(() => n++, 16);
  setTimeout(() => { clearInterval(t); r(n / 2); }, 2000);
})`;

// Counts every message the stage's port delivers without touching production
// code: a listener added beside the app's own, on each port as it arrives.
const STAGE_COUNTER_JS = `(() => {
  window.__capStageMsgs = 0;
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.data !== 'av:stage-port' || ev.ports.length !== 1) return;
    ev.ports[0].addEventListener('message', () => { window.__capStageMsgs++; });
  });
})()`;

// Proves the hold is what keeps a hidden main window's timers at full rate, so
// the rate assertion above cannot pass on a harness that never throttles.
//
// It needs its own, SILENT window. Measured: Chromium does not throttle a page
// whose audio graph is live (a plain setInterval(16) in the hidden demo page
// ticked at 62.5/s with the hold removed), and the exemption outlives
// switching Live off, closing every AudioContext and stopping the stream. The
// same page loaded with Live off from the start throttles to 1.5/s. Hence:
// with music playing the real main window is not throttled anyway, and the
// hold matters for the quiet stretches (paused, between tracks), where it
// keeps the stage's feed and its idle detection honest.
async function runThrottleControl(scene) {
  const win = makeWindow(scene.width, scene.height, false, false, 1, true, true);
  try {
    const capture = { ...scene.capture, storage: { ...(scene.capture || {}).storage, 'av.eq.playthrough': 'false' } };
    await win.webContents.session.clearStorageData({ storages: ['localstorage'] });
    await win.loadFile(path.join(stageDir, 'index.html'), {
      query: { cap: Buffer.from(JSON.stringify(capture)).toString('base64') },
    });
    if (!(await waitForApp(win))) throw new Error('control: app never became ready');
    const vis = await win.webContents.executeJavaScript('document.visibilityState');
    if (vis !== 'hidden') throw new Error(`control: page is ${vis}, not hidden`);
    await sleep(STAGE_THROTTLE_GRACE_MS);
    const noHold = await win.webContents.executeJavaScript(STAGE_PROBE_JS);
    say(`[capture] ${scene.name}: control, silent hidden window, NO hold: ${noHold.toFixed(1)} timer ticks/s`);
    if (!(noHold < STAGE_COLLAPSED_RATE_PER_S)) {
      throw new Error(`control failed: ${noHold.toFixed(1)}/s with no hold; this window is not throttled, so the hold assertion would be vacuous`);
    }
    // throttleHolds.ts: the same call the main process makes while the Stage is open.
    win.webContents.setBackgroundThrottling(false);
    await sleep(1000);
    const held = await win.webContents.executeJavaScript(STAGE_PROBE_JS);
    say(`[capture] ${scene.name}: control, silent hidden window, hold on: ${held.toFixed(1)} timer ticks/s`);
    // Proves the hold is what un-throttles this window: same page, hold on.
    if (!(held > STAGE_WIRED_RATE_PER_S)) throw new Error(`control: ${held.toFixed(1)}/s with the hold, needs > ${STAGE_WIRED_RATE_PER_S}`);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

// ── Perform, record, replay and edit, end to end ──────────────────────────
// The pure modules each have check:stage cases; this is the one place the
// whole path runs in the real two-window setup: keys into the Stage, a take
// into localStorage, the song clock carrying a seek from the main window's
// Spotify poll back into replay, and an edit in the timeline landing in the
// stored take. Each joint between them has failed silently somewhere before.

const STAGE_SONGS_KEY = 'av.stage.songs.v1';
// Saves are debounced 500 ms (D16). Read sooner and the store is the old one,
// which reads as a take that was never saved. This is only the floor: every
// store change restarts the debounce, and the song map saves on its own while
// a song plays, so a take can land later. Read once at 700 ms, a run reported
// "0 takes" for a take that was there. After the floor the store is polled.
const STAGE_SAVE_WAIT_MS = 700;
const STAGE_SAVE_POLL_MS = 3000;
const STAGE_HOLD_MS = 1000;
// Between presses, so each edge lands at its own song time, as a person's do.
const STAGE_KEY_GAP_MS = 150;
// #hrec follows the show's 4 Hz HUD tick, so it can trail R by 250 ms.
const STAGE_HUD_WAIT_MS = 1500;
// Ahead of the take's first event: the poll that reads the seek lands up to
// one active poll (1.5 s) after it, and the replay should still have 3 s to show.
const STAGE_REPLAY_LEAD_MS = 4500;
const STAGE_REPLAY_WITHIN_MS = 6000;
const STAGE_REPLAY_AFTER_MS = 1000;
// padsReplay comes from the same 4 Hz tick, so `rep` can trail the song by
// up to 250 ms, plus a read's round trip.
const STAGE_TICK_SLACK_MS = 350;
// A pad reads as playing until its cue hands the lane back, on the next whole
// beat after its off (useLiveShow's padsLit, handbackBeat). Measured: rep held
// 580 ms past a hold's off at 100 BPM. The slowest tempo the HUD check passes
// sets the longest beat, and with the tick it still ends inside the brief's 1 s.
const STAGE_BEAT_MAX_MS = 60000 / (STAGE_EXPECT_BPM - STAGE_BPM_TOLERANCE);
const STAGE_SAMPLE_MS = 50;
// The song clock moves only when the main window's Spotify poll lands. This
// main window is hidden, as it is at a gig with the Stage full screen on a
// projector, and a hidden window used to poll every 10 s: an outside pause,
// seek or skip reached the Stage up to 10 s late, with cues firing over
// silence or an old take over the next song. This scene had to hold the
// fixture at the seek target until that poll read it, which hid exactly
// that. While a Stage port is open the main window now polls at its visible
// rate (stageFeedOpen in src/stage/useStageFeed.ts), so ONE seek, made as a
// person makes it, must show on the Stage's clock within this.
const STAGE_SEEK_REACH_MS = 3000;
const STAGE_POLL_WAIT_MS = 15000;
// The poll reads the seek plus however long the fixture has played since,
// which is up to one active poll. A poll that raced the seek reads the old
// position, about 9 s ahead, and would otherwise fail much later as a pad
// that never lit.
const STAGE_SEEK_READ_TOLERANCE_MS = 1000;
// #htime floors to whole seconds and follows a 4 Hz HUD tick. Before the seek
// lands it reads about 9 s from the target, so this tells the two apart.
const STAGE_CLOCK_TOLERANCE_S = 2;
const STAGE_EDIT_SHIFT_MS = 2000;
const STAGE_EDIT_TOLERANCE_MS = 1;
// Past the take's last event before the lane modes are measured: in Hands on
// a take still lights its lanes, and a lit laser is not the darkness tested.
const STAGE_PAST_TAKE_MS = 500;
const STAGE_PAST_TAKE_WAIT_MS = 15000;
// Ruling R62: the deck lip is set dressing, not a lane, so it stays
// audio-reactive in Hands on and only Blackout darkens it. Hands on is held
// to Blackout's luminance plus this, not to a flat 0.02.
const STAGE_HANDSON_OVER_BLACKOUT = 0.005;
const STAGE_FADE_MS = 1500;
const STAGE_LUM_SAMPLES = 5;
const STAGE_LUM_EVERY_MS = 150;

const pad2 = (n, w) => String(n).padStart(w, '0');
/** src/stage/takeEdit.ts's formatClock: what #ev-start shows and reads back. */
const fmtTakeClock = (ms) => {
  const t = Math.max(0, Math.round(ms));
  return `${pad2(Math.floor(t / 60000), 2)}:${pad2(Math.floor(t / 1000) % 60, 2)}.${pad2(t % 1000, 3)}`;
};
const laneOf = (e) => (e.cue && e.cue.target ? e.cue.target.lane : null);

async function runStagePerform(scene, main, stageWin) {
  const js = (code) => stageWin.webContents.executeJavaScript(code);
  const q = JSON.stringify;
  // The windows are unfocusable, so OS input is not an option; these are the
  // events the page's own listeners read.
  const key = (type, code, k) => js(`window.dispatchEvent(new KeyboardEvent(${q(type)}, { code: ${q(code)}, key: ${q(k)} }))`);
  const press = async (code, k) => { await key('keydown', code, k); await key('keyup', code, k); };
  const click = async (sel) => {
    const ok = await js(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.click(); return true; })()`);
    if (!ok) throw new Error(`${sel} not found in the stage window`);
  };
  const waitFor = async (what, read, timeoutMs) => {
    const t0 = Date.now();
    for (;;) {
      const v = await read();
      if (v) return v;
      if (Date.now() - t0 > timeoutMs) throw new Error(`${what} not seen within ${timeoutMs} ms`);
      await sleep(STAGE_SAMPLE_MS);
    }
  };
  const shown = (sel) => () => js(`!!document.querySelector(${q(sel)})`);
  const readSongs = async () => {
    const t = await js(`localStorage.getItem(${q(STAGE_SONGS_KEY)})`);
    return t === null ? null : JSON.parse(t);
  };
  /** The only take of the only song, or a reason it is not that. */
  const onlyTake = (store, trackId) => {
    const ids = store && store.songs ? Object.keys(store.songs) : [];
    if (ids.length !== 1) throw new Error(`${STAGE_SONGS_KEY} holds ${ids.length} songs, not 1: ${q(ids)}`);
    if (ids[0] !== trackId) throw new Error(`the song is keyed ${q(ids[0])}, not the playing track ${q(trackId)}`);
    const doc = store.songs[trackId];
    if (doc.takes.length !== 1) throw new Error(`the song has ${doc.takes.length} takes, not 1`);
    return doc.takes[0];
  };
  const brief = (evs) => evs.map((e) => `${laneOf(e)}:${e.kind}@${Math.round(e.tMs)}`).join(' ');
  /** `check` run on the stored songs until it stops throwing; past the poll, its last reason is the error. */
  let settledMs = 0;
  const settled = async (check) => {
    await sleep(STAGE_SAVE_WAIT_MS);
    const t0 = Date.now();
    for (;;) {
      let why;
      try {
        const v = check(await readSongs());
        settledMs = STAGE_SAVE_WAIT_MS + Date.now() - t0;
        return v;
      } catch (e) {
        why = e.message;
      }
      if (Date.now() - t0 > STAGE_SAVE_POLL_MS) throw new Error(`${why} (still, ${STAGE_SAVE_WAIT_MS + STAGE_SAVE_POLL_MS} ms on)`);
      await sleep(STAGE_SAMPLE_MS);
    }
  };

  // ── Record ──────────────────────────────────────────────────────────────
  // The fixture, read the way the app reads it: the id a take must be kept under.
  const trackId = await main.webContents.executeJavaScript(
    "fetch('https://api.spotify.com/v1/me/player').then((r) => r.json()).then((j) => j.item.id)");
  await click('#tab-perform');
  await press('KeyR', 'r');
  await waitFor('#hrec after R', shown('#hrec'), STAGE_HUD_WAIT_MS);
  await press('Digit1', '1');
  await sleep(STAGE_KEY_GAP_MS);
  await key('keydown', 'KeyQ', 'q');
  await sleep(STAGE_HOLD_MS);
  await key('keyup', 'KeyQ', 'q');
  await sleep(STAGE_KEY_GAP_MS);
  await press('KeyA', 'a');
  await sleep(STAGE_KEY_GAP_MS);
  await press('KeyR', 'r');
  await waitFor('#hrec gone after the second R', async () => !(await shown('#hrec')()), STAGE_HUD_WAIT_MS);
  const take = await settled((store) => {
    const t = onlyTake(store, trackId);
    // A tap (on, off), a 1 s hold (on, off) and a shot.
    if (t.events.length !== 5) throw new Error(`the take has ${t.events.length} events, not 5: ${brief(t.events)}`);
    return t;
  });
  say(`[capture] ${scene.name}: recorded ${take.events.length} events on ${trackId}, stored within ${settledMs} ms: ${brief(take.events)}`);
  const find = (evs, lane, kind) => {
    const e = evs.find((x) => laneOf(x) === lane && x.kind === kind);
    if (!e) throw new Error(`no ${lane} ${kind} in the take: ${brief(evs)}`);
    return e;
  };
  const headsOn = find(take.events, 'beams', 'on'), headsOff = find(take.events, 'beams', 'off');
  find(take.events, 'strobes', 'shot');
  const laserOn = find(take.events, 'lasers', 'on'), laserOff = find(take.events, 'lasers', 'off');
  if (headsOn.span !== headsOff.span || laserOn.span !== laserOff.span) throw new Error('an on and its off do not share a span');

  // ── Replay ──────────────────────────────────────────────────────────────
  const firstMs = Math.min(...take.events.map((e) => e.tMs));
  const seekMs = Math.max(0, Math.round(firstMs - STAGE_REPLAY_LEAD_MS));
  // One seek, as a person makes it in Spotify, and the first poll after it.
  const sentAt = Date.now();
  const polled = main.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const f = window.fetch;
    const done = (v, err) => { window.fetch = f; err ? reject(err) : resolve(v); };
    const giveUp = setTimeout(() => done(null, new Error('no playback poll in ${STAGE_POLL_WAIT_MS} ms')), ${STAGE_POLL_WAIT_MS});
    let seekAt = 0;
    window.fetch = async (input, init) => {
      const res = await f(input, init);
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (seekAt && ((init && init.method) || 'GET').toUpperCase() === 'GET' && url.pathname === '/v1/me/player') {
        clearTimeout(giveUp);
        const at = Date.now();
        res.clone().json().then((j) => done({ seekAt, at, progressMs: j.progress_ms, trackId: j.item && j.item.id }), (e) => done(null, e));
      }
      return res;
    };
    seekAt = Date.now();
    f('https://api.spotify.com/v1/me/player/seek?position_ms=${seekMs}', { method: 'PUT' }).catch((e) => done(null, e));
  })`);
  // Read on the Stage: its song clock showing the seek is what a person sees.
  const clockAt = async () => {
    const t = await js("(() => { const e = document.querySelector('#htime'); return e ? e.textContent : null; })()");
    const m = /^(\d+):(\d\d) \//.exec(t || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  let reachedAt = null, lastClockS = null;
  while (Date.now() - sentAt <= STAGE_POLL_WAIT_MS) {
    lastClockS = await clockAt();
    const w = Date.now();
    if (lastClockS !== null && Math.abs(lastClockS - (seekMs + (w - sentAt)) / 1000) <= STAGE_CLOCK_TOLERANCE_S) {
      reachedAt = w;
      break;
    }
    await sleep(STAGE_SAMPLE_MS);
  }
  const poll = await polled;
  if (poll.trackId !== trackId) throw new Error(`the poll after the seek read track ${q(poll.trackId)}, not ${q(trackId)}`);
  const readAt = seekMs + (poll.at - poll.seekAt);
  if (!(Math.abs(poll.progressMs - readAt) <= STAGE_SEEK_READ_TOLERANCE_MS)) {
    throw new Error(`the poll after the seek read ${poll.progressMs} ms, not ${readAt} ± ${STAGE_SEEK_READ_TOLERANCE_MS}: it raced the seek`);
  }
  /** The fixture's position at a harness wall-clock time: it plays on from the poll. */
  const songAt = (w) => poll.progressMs + (w - poll.at);
  const reachMs = reachedAt === null ? null : reachedAt - poll.seekAt;
  say(`[capture] ${scene.name}: one seek to ${seekMs} ms (first event ${Math.round(firstMs)}); the main window's poll read it ${poll.at - poll.seekAt} ms later at ${poll.progressMs} ms; the Stage's clock showed it ${reachMs === null ? 'never' : `${reachMs} ms`} after the seek (bound ${STAGE_SEEK_REACH_MS})`);
  if (reachMs === null) throw new Error(`the Stage's clock never showed the seek to ${seekMs} ms in ${STAGE_POLL_WAIT_MS} ms (last read ${lastClockS} s)`);
  if (reachMs > STAGE_SEEK_REACH_MS) throw new Error(`the seek reached the Stage ${reachMs} ms after it was made, over ${STAGE_SEEK_REACH_MS}: the hidden main window is polling at its hidden rate`);

  const padSel = `[data-pad=${q(headsOn.cue.padId)}]`;
  const endMs = headsOff.tMs + STAGE_REPLAY_AFTER_MS + STAGE_TICK_SLACK_MS;
  const samples = [];
  for (;;) {
    const rep = await js(`(() => { const p = document.querySelector(${q(padSel)}); return p ? p.classList.contains('rep') : null; })()`);
    const w = Date.now();
    if (rep === null) throw new Error(`${padSel} (Heads ballyhoo) is not in the Perform tab`);
    samples.push({ ms: songAt(w), afterMs: w - poll.at, rep });
    if (songAt(w) > endMs || w - poll.at > STAGE_POLL_WAIT_MS) break;
    await sleep(STAGE_SAMPLE_MS);
  }
  const lit = samples.filter((s) => s.rep);
  const span = `${Math.round(headsOn.tMs)}-${Math.round(headsOff.tMs)} ms`;
  say(`[capture] ${scene.name}: Heads ballyhoo span ${span}; rep seen ${lit.length ? `${Math.round(lit[0].ms)}-${Math.round(lit[lit.length - 1].ms)} ms, first ${(lit[0].afterMs / 1000).toFixed(2)} s after the seek landed` : 'never'}`);
  if (!lit.length) throw new Error(`Heads ballyhoo never showed rep during its replayed span ${span}`);
  if (lit[0].afterMs > STAGE_REPLAY_WITHIN_MS) throw new Error(`rep first showed ${lit[0].afterMs} ms after the seek, over ${STAGE_REPLAY_WITHIN_MS}`);
  // In time, not just at some point: a replay running a beat early or late
  // still lights the pad, and only the song time it lit at tells them apart.
  const outside = lit.filter((s) => s.ms < headsOn.tMs - STAGE_SAMPLE_MS
    || s.ms > headsOff.tMs + STAGE_BEAT_MAX_MS + STAGE_TICK_SLACK_MS);
  if (outside.length) throw new Error(`rep shown outside the span ${span} at ${outside.map((s) => Math.round(s.ms)).join(', ')} ms`);
  const after = samples.filter((s) => s.ms >= headsOff.tMs + STAGE_REPLAY_AFTER_MS);
  if (!after.length) throw new Error('no sample 1 s after the span: the loop stopped early');
  if (after.some((s) => s.rep)) throw new Error(`rep still shown ${STAGE_REPLAY_AFTER_MS} ms after the span ${span}`);

  // ── Edit ────────────────────────────────────────────────────────────────
  await press('KeyT', 't');
  await waitFor('the timeline dock after T', () => js(
    "(() => { const c = document.querySelector('#tl'); return !!c && Number(c.dataset.pxPerMs) > 0; })()"), STAGE_HUD_WAIT_MS);
  // One task: the playhead pages the view on its own frames, so the view the
  // click is aimed with must be the view it lands on.
  const aim = await js(`(() => {
    const c = document.querySelector('#tl');
    const li = [...document.querySelectorAll('[data-lane-mode]')].map((e) => e.dataset.laneMode).indexOf('lasers');
    // Scrolled to the block: the dock opens on the playhead, which is past it.
    c.dispatchEvent(new WheelEvent('wheel', {
      deltaX: (${laserOn.tMs - 1000} - Number(c.dataset.ms0)) * Number(c.dataset.pxPerMs), bubbles: true, cancelable: true,
    }));
    const d = c.dataset, ms0 = Number(d.ms0), ppm = Number(d.pxPerMs), labelW = Number(d.labelW);
    const x = labelW + (${(laserOn.tMs + laserOff.tMs) / 2} - ms0) * ppm;
    const y = Number(d.lanesY) + li * Number(d.rowH) + Number(d.rowH) / 2;
    const r = c.getBoundingClientRect();
    if (li < 0 || x < labelW || x > r.width) return { li, x, y, ok: false };
    // pointerId 1 is the mouse, which Chromium always counts as active, so the
    // dock's setPointerCapture accepts it.
    const o = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: r.left + x, clientY: r.top + y };
    c.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
    c.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
    return { li, x, y, ok: true };
  })()`);
  if (!aim.ok) throw new Error(`the lasers block is not on the timeline: ${q(aim)}`);
  await waitFor('#ev-start after clicking the lasers block', shown('#ev-start'), STAGE_HUD_WAIT_MS);
  const was = await js("document.querySelector('#ev-start').value");
  if (was !== fmtTakeClock(laserOn.tMs)) throw new Error(`#ev-start reads ${q(was)}, not the lasers block's ${fmtTakeClock(laserOn.tMs)}`);
  const typed = fmtTakeClock(laserOn.tMs + STAGE_EDIT_SHIFT_MS);
  // The native setter: React skips an input event whose value it set itself,
  // so assigning .value would leave the field's draft untouched.
  await js(`(() => {
    const i = document.querySelector('#ev-start');
    i.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${q(typed)});
    i.dispatchEvent(new Event('input', { bubbles: true }));
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  })()`);
  // Still focused: the field's blur commits a draft too (TimeField's onBlur),
  // so blurring before the store moved would pass with Enter broken, and
  // Enter is the contract ("Press Enter to move it").
  const { edited, movedOn } = await settled((store) => {
    const t = onlyTake(store, trackId);
    const on = t.events.find((e) => e.span === laserOn.span && e.kind === 'on');
    if (!on) throw new Error(`the lasers on is gone after the edit: ${brief(t.events)}`);
    const moved = on.tMs - laserOn.tMs;
    if (!(Math.abs(moved - STAGE_EDIT_SHIFT_MS) <= STAGE_EDIT_TOLERANCE_MS)) {
      throw new Error(`the stored lasers on moved ${moved} ms after Enter, not ${STAGE_EDIT_SHIFT_MS} ± ${STAGE_EDIT_TOLERANCE_MS}`);
    }
    return { edited: t, movedOn: on };
  });
  say(`[capture] ${scene.name}: #ev-start ${was} -> ${typed}, Enter; stored lasers on ${Math.round(laserOn.tMs)} -> ${Math.round(movedOn.tMs)} (moved ${(movedOn.tMs - laserOn.tMs).toFixed(1)} ms, stored within ${settledMs} ms)`);
  // Out of the field now, or T (which a focused text field keeps) cannot close the dock.
  await js("document.querySelector('#ev-start').blur()");
  const dockShot = await shoot(stageWin, `${scene.name}-dock`, scene.scale);

  // ── Lane modes ──────────────────────────────────────────────────────────
  // The dock closed again first: open, it takes up to 55% of the window, and
  // the bounds below were measured over the whole view. (Before the dock was
  // capped it left a strip under 40 px tall at 1280x800, whose mean was the
  // truss's dark top, not the stage.)
  await press('KeyT', 't');
  await waitFor('the timeline dock to close after T', async () => !(await shown('#timeline')()), STAGE_HUD_WAIT_MS);
  const lastMs = Math.max(...edited.events.map((e) => e.tMs));
  await waitFor('the song to pass the take', async () => songAt(Date.now()) > lastMs + STAGE_PAST_TAKE_MS, STAGE_PAST_TAKE_WAIT_MS);
  const busy = await js(`document.querySelectorAll('.pad.rep, .pad.rep-lane, .pad[aria-pressed="true"]').length`);
  if (busy) throw new Error(`${busy} pads still lit or replaying past the take's last event`);
  /** The 3D canvas only: the HUD over it is text, not the show, so it is hidden while sampled. */
  let lumRect = null;
  const lum = async () => {
    let sum = 0;
    for (let n = 0; n < STAGE_LUM_SAMPLES; n++) {
      const r = await js(`(() => { const b = document.querySelector('.stage-view canvas').getBoundingClientRect();
        return { x: Math.round(b.left), y: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) }; })()`);
      lumRect = r;
      const px = (await stageWin.webContents.capturePage(r)).toBitmap();
      // BGRA: Skia's native order on macOS. The weights are the scratchpad
      // harness's __lum, so the numbers compare with Task 2b's.
      let s = 0;
      for (let i = 0; i < px.length; i += 4) s += 0.0722 * px[i] + 0.7152 * px[i + 1] + 0.2126 * px[i + 2];
      sum += s / 255 / (px.length / 4);
      await sleep(STAGE_LUM_EVERY_MS);
    }
    return sum / STAGE_LUM_SAMPLES;
  };
  const pressed = (sel) => js(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.getAttribute('aria-pressed') : null; })()`);
  await click('#mode-handson');
  if ((await pressed('#mode-handson')) !== 'true') throw new Error('#mode-handson is not pressed after clicking it');
  await js("(() => { const s = document.createElement('style'); s.id = 'cap-no-hud'; s.textContent = '.stage-view .hud { visibility: hidden !important; }'; document.head.append(s); })()");
  await sleep(STAGE_FADE_MS);
  const handsOn = await lum();
  // Blackout in the same conditions, held as a person holds X.
  await key('keydown', 'KeyX', 'x');
  await sleep(STAGE_FADE_MS);
  const blackout = await lum();
  await key('keyup', 'KeyX', 'x');
  await click('#mode-mix');
  if ((await pressed('#mode-mix')) !== 'true') throw new Error('#mode-mix is not pressed after clicking it');
  await sleep(STAGE_FADE_MS);
  const mix = await lum();
  await js("document.querySelector('#cap-no-hud').remove()");
  say(`[capture] ${scene.name}: canvas ${lumRect.width}x${lumRect.height} luminance, Hands on ${handsOn.toFixed(5)}, Blackout ${blackout.toFixed(5)}, Mix ${mix.toFixed(5)} (bound: Hands on <= Blackout + ${STAGE_HANDSON_OVER_BLACKOUT})`);
  if (!(handsOn <= blackout + STAGE_HANDSON_OVER_BLACKOUT)) {
    throw new Error(`Hands on reads ${handsOn.toFixed(5)}, over Blackout ${blackout.toFixed(5)} + ${STAGE_HANDSON_OVER_BLACKOUT}: an AI lane is still lit`);
  }
  // A capture that never saw the lights (a blank or uncomposited canvas) reads
  // Hands on and Blackout alike and passes the bound above. The AI lighting
  // the stage again in Mix is what makes that pass mean something. Measured
  // 0.114 in a Breakdown, against 0.019 for Blackout.
  if (!(mix > blackout + STAGE_HANDSON_OVER_BLACKOUT)) {
    throw new Error(`Mix reads ${mix.toFixed(5)}, no brighter than Blackout ${blackout.toFixed(5)}: the capture cannot see the lights, so the dark check proves nothing`);
  }
  return dockShot;
}

async function runStageScene(scene) {
  await runThrottleControl(scene);
  // Throttling left ON in makeWindow, so the hold below is what is tested.
  // Never shown and never painted: that is the only way short of minimize()
  // to get document.visibilityState 'hidden' here. Measured on a bare window,
  // 12 s after the call: hide() and app.hide() both leave it 'visible' with
  // timers at 62.7/s; minimize() and paintWhenInitiallyHidden:false give
  // 'hidden' at 1.3-1.7/s. minimize() would put a Dock tile on the user's screen.
  const main = makeWindow(scene.width, scene.height, false, false, 1, true, true);
  const stageWin = makeWindow(1280, 800, true);
  let pair = null;
  try {
    // Same as stageWindow.ts: a fresh pair on EVERY load of either window,
    // because a MessagePort dies with the page that holds it.
    const link = () => {
      if (main.isDestroyed() || stageWin.isDestroyed()) return;
      if (pair) { pair.port1.close(); pair.port2.close(); }
      pair = new MessageChannelMain();
      main.webContents.postMessage('stage:port', null, [pair.port1]);
      stageWin.webContents.postMessage('stage:port', null, [pair.port2]);
    };
    main.webContents.on('did-finish-load', link);
    // The counter has to be in the page BEFORE the port arrives: dom-ready and
    // did-finish-load land in the same millisecond, and an injected script
    // loses that race, so the stage's link waits for it. (Measured: without
    // this the counter read 0 forever while the HUD worked.)
    let counterReady = Promise.resolve();
    stageWin.webContents.on('dom-ready', () => {
      counterReady = stageWin.webContents.executeJavaScript(STAGE_COUNTER_JS)
        .catch((e) => say(`[capture] counter inject failed: ${e.message}`));
    });
    stageWin.webContents.on('did-finish-load', () => { void counterReady.then(link); });
    // throttleHolds.ts: the feed's timers must not slow to 1 Hz when the main
    // window is covered by the Stage it feeds. On from the moment the stage
    // opens, as in the app.
    main.webContents.setBackgroundThrottling(false);
    await main.webContents.session.clearStorageData({ storages: ['localstorage'] });
    const cap = Buffer.from(JSON.stringify(scene.capture || {})).toString('base64');
    await main.loadFile(path.join(stageDir, 'index.html'), { query: { cap } });
    if (!(await waitForApp(main))) throw new Error('app never became ready');
    await stageWin.loadFile(path.join(stageDir, 'stage.html'));
    const readHud = () => stageWin.webContents.executeJavaScript(`(() => {
      const h = document.querySelector('#hud');
      return { text: h ? h.innerText : null, b: h && h.querySelector('b') ? h.querySelector('b').textContent : null };
    })()`);
    await sleep(STAGE_EARLY_MS);
    const early = await readHud();
    say(`[capture] ${scene.name}: HUD at ${STAGE_EARLY_MS / 1000} s, before any tempo: ${JSON.stringify((early && early.text || '').replace(/\s+/g, ' '))}`);
    if (!early || early.text === null) throw new Error('stage HUD not found');
    if (/\d+ BPM/.test(early.text)) throw new Error(`HUD shows a tempo before the detector can have one: ${JSON.stringify(early.text)}`);
    await sleep(STAGE_SOAK_MS - STAGE_EARLY_MS);

    const hud = await readHud();
    if (!hud || hud.text === null) throw new Error('stage HUD not found');
    if (/^Waiting for music/.test(hud.b || '')) throw new Error(`HUD still waiting: ${JSON.stringify(hud.text)}`);
    const bpm = /(\d+) BPM/.exec(hud.text);
    if (!bpm || !(Math.abs(Number(bpm[1]) - STAGE_EXPECT_BPM) <= STAGE_BPM_TOLERANCE)) {
      throw new Error(`BPM ${bpm ? bpm[1] : 'missing'} is not within ${STAGE_BPM_TOLERANCE} of ${STAGE_EXPECT_BPM}: ${JSON.stringify(hud.text)}`);
    }
    if (!STAGE_SECTIONS.includes(hud.b)) throw new Error(`section "${hud.b}" is not one of ${STAGE_SECTIONS.join(', ')}`);
    say(`[capture] ${scene.name}: HUD ${JSON.stringify(hud.text.replace(/\s+/g, ' '))} (section ${hud.b}, ${bpm[1]} BPM)`);

    // ── The song clock reaches the stage ──────────────────────────────────
    // Position messages are the only thing that fills #htime; a clock that
    // never arrives leaves it absent and every replay later has no time.
    const readTime = () => stageWin.webContents.executeJavaScript(
      "(() => { const e = document.querySelector('#htime'); return e ? e.textContent : null; })()");
    const clockS = (t) => {
      const m = /^(\d+):(\d\d) \/ \d+:\d\d/.exec(t || '');
      if (!m) throw new Error(`#htime is not a clock: ${JSON.stringify(t)}`);
      return Number(m[1]) * 60 + Number(m[2]);
    };
    const time0 = await readTime();
    const time0S = clockS(time0);
    await sleep(2000);
    const time1 = await readTime();
    const advancedS = clockS(time1) - time0S;
    say(`[capture] ${scene.name}: #htime ${JSON.stringify(time0)} then, 2 s later, ${JSON.stringify(time1)} (advanced ${advancedS} s)`);
    // The readout floors to whole seconds, so 2 s of clock can read as 1 to 3.
    if (!(Math.abs(advancedS - 2) <= 1)) throw new Error(`#htime advanced ${advancedS} s in 2 s: ${JSON.stringify([time0, time1])}`);

    const shot = await shoot(stageWin, scene.name, scene.scale);
    const count = async () => {
      const n = await stageWin.webContents.executeJavaScript('window.__capStageMsgs');
      // Undefined means the injected counter is not in the page (a reload
      // that skipped dom-ready); NaN in a rate message would hide that.
      if (typeof n !== 'number') throw new Error('stage page counter window.__capStageMsgs is undefined: injection missed');
      return n;
    };
    // A counter that never moved while visible means the counter is broken,
    // not the throttle; say so before the hidden measurement blames the app.
    // Proves the counter and the link work, over the same 3 s window as the
    // hidden measurement so one slow second cannot fail it.
    const visible0 = await count();
    await sleep(STAGE_RATE_WINDOW_MS);
    const visibleRate = ((await count()) - visible0) / (STAGE_RATE_WINDOW_MS / 1000);
    say(`[capture] ${scene.name}: visible-window feed ${visibleRate.toFixed(1)} msg/s`);
    if (!(visibleRate > STAGE_WIRED_RATE_PER_S)) throw new Error(`visible feed only ${visibleRate.toFixed(1)} msg/s: counter or link broken`);

    // ── The feed while the main window is hidden ──────────────────────────
    // With music playing: the page is hidden to Chromium (never painted, the
    // hold on, as when the stage is open) and the stage must still receive
    // the feed at full rate (spec D3).
    const vis = await main.webContents.executeJavaScript('document.visibilityState');
    if (vis !== 'hidden') throw new Error(`index page is ${vis}, not hidden`);
    await sleep(STAGE_THROTTLE_GRACE_MS);
    const c0 = await count();
    await sleep(STAGE_RATE_WINDOW_MS);
    const rate = ((await count()) - c0) / (STAGE_RATE_WINDOW_MS / 1000);
    say(`[capture] ${scene.name}: hidden window, music playing, hold on: ${rate.toFixed(1)} msg/s`);
    // Proves the feed still reaches the stage, unthrottled, from a hidden main window.
    if (!(rate > STAGE_WIRED_RATE_PER_S)) {
      throw new Error(`hidden-window feed ${rate.toFixed(1)} msg/s, needs > ${STAGE_WIRED_RATE_PER_S}`);
    }

    return [shot, await runStagePerform(scene, main, stageWin)];
  } finally {
    // The ports die with the windows anyway; closing them first keeps the
    // pair from outliving the scene if a later scene ever shares the process.
    if (pair) { pair.port1.close(); pair.port2.close(); }
    for (const w of [main, stageWin]) if (!w.isDestroyed()) w.destroy();
  }
}

// ── Run ───────────────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const results = [];

  for (const scene of scenes) {
   // Per-scene isolation: one broken scene must not cost the whole run.
   let win = null;
   try {
    if (scene.stage) {
      results.push(...(await runStageScene(scene)));
      say(`[capture] ${scene.name}: ok`);
      await sleep(120);
      continue;
    }
    win = makeWindow(scene.width, scene.height, !!scene.clip, !!scene.video, scene.video?.pageScale);
    const page = scene.page === 'notch' ? 'notch.html' : 'index.html';
    // Each scene starts from empty storage so a previous scene's seeded
    // settings cannot leak into it.
    await win.webContents.session.clearStorageData({ storages: ['localstorage'] });
    await win.loadFile(path.join(stageDir, page), {
      query: { cap: Buffer.from(JSON.stringify(scene.capture || {})).toString('base64') },
    });

    if (page === 'index.html') {
      const ok = await waitForApp(win);
      if (!ok) {
        say(`[capture] ${scene.name}: app never became ready`);
        win.destroy();
        continue;
      }
    }

    // Windows that are normally driven by the main process — the notch panel
    // has no session of its own and renders nothing until it is told what is
    // playing.
    for (const [channel, payload] of scene.send || []) {
      win.webContents.send(channel, payload);
    }

    if (scene.prepare) {
      const r = await win.webContents.executeJavaScript(scene.prepare).catch((e) => {
        say(`[capture] ${scene.name}: prepare threw — ${e.message}`);
        return null;
      });
      // A selector that matched nothing is the most likely scene bug, and it
      // otherwise shows up as a correct-looking screenshot of the wrong view.
      if (r === false) say(`[capture] ${scene.name}: prepare returned false (selector matched nothing)`);
    }

    if (scene.backdropFrom) await setBackdrop(win, scene);
    await sleep(scene.settleMs ?? 2500);
    if (scene.video) {
      results.push(await recordWindow(win, scene, scene.tour && (() => playTour(win, scene))));
    } else if (scene.clip) {
      results.push(await recordCanvas(win, scene));
    } else {
      results.push(await shoot(win, scene.name, scene.scale));
    }
    say(`[capture] ${scene.name}: ok`);
   } catch (err) {
    say(`[capture] ${scene.name}: FAILED — ${err && err.stack ? err.stack.split('\n')[0] : err}`);
   } finally {
    if (win && !win.isDestroyed()) win.destroy();
   }
   await sleep(120);
  }

  // A file, not stdout: survives the quit, and lets the caller read results
  // even when Electron has written noise all over the console.
  fs.writeFileSync(path.join(outDir, '_results.json'), JSON.stringify(results, null, 1));
  app.quit();
});
