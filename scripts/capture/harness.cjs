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
    return shot;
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
      results.push(await runStageScene(scene));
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
