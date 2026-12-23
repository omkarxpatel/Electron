const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── The DJ says its line ───────────────────────────────────────────────
// Once, when it scrolls into view: the words arrive as they would be spoken
// and the robot's mouth moves until the last one lands. It sits in the DJ
// section, below the fold, so playing it on load would finish before anyone
// saw it. The line is plain text in the HTML, so without this script, or
// with reduced motion, it simply reads as-is.
(() => {
  const line = document.getElementById('said-line');
  const bot = document.querySelector('.bot-dj');
  if (!line || !bot || reduceMotion || !('IntersectionObserver' in window)) return;
  // Split on ordinary spaces only: the non-breaking ones keep "RÜFÜS DU SOL"
  // and "18 BPM up" together, as a word each.
  const words = line.textContent.split(' ');
  line.textContent = '';
  words.forEach((word, i) => {
    const span = document.createElement('span');
    span.className = 'w';
    span.style.setProperty('--i', String(i));
    span.textContent = word;
    line.append(span, i < words.length - 1 ? ' ' : '');
  });
  // Hidden and held from the start, so the words don't show, vanish and
  // then arrive again when it plays.
  const said = line.closest('.said');
  said.classList.add('is-saying', 'is-waiting');
  // Matches the CSS: 250 ms lead-in, 120 ms a word, 420 ms for the last to settle.
  const doneMs = 250 + words.length * 120 + 420;
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    said.classList.remove('is-waiting');
    bot.classList.add('is-talking');
    setTimeout(() => bot.classList.remove('is-talking'), doneMs);
  }, { threshold: 0.6 });
  seen.observe(line);
})();

// ── Video play / pause ─────────────────────────────────────────────────
// Every clip loops, so each one gets a visible way to stop it. With reduced
// motion nothing plays until asked.
document.querySelectorAll('.screen-video').forEach((fig) => {
  const video = fig.querySelector('video');
  const btn = fig.querySelector('.vid-toggle');
  if (!video || !btn) return;
  const sync = () => {
    btn.textContent = video.paused ? 'Play' : 'Pause';
    btn.setAttribute('aria-label', (video.paused ? 'Play' : 'Pause') + ' video');
  };
  if (reduceMotion && video.autoplay) {
    video.autoplay = false;
    video.pause();
  }
  btn.addEventListener('click', () => {
    if (video.paused) void video.play();
    else video.pause();
  });
  video.addEventListener('play', sync);
  video.addEventListener('pause', sync);
  sync();
});

// ── Copy buttons ───────────────────────────────────────────────────────
// The install hinges on people running shell commands exactly, so make them
// impossible to mis-select.
document.querySelectorAll('.code').forEach((block) => {
  const btn = block.querySelector('.copy');
  const code = block.querySelector('code');
  if (!btn || !code) return;
  btn.addEventListener('click', async () => {
    // innerText, not textContent: it keeps the line breaks <pre> renders.
    try {
      await navigator.clipboard.writeText(code.innerText.trim());
      btn.textContent = 'Copied';
      btn.classList.add('done');
    } catch {
      btn.textContent = 'Press ⌘C';
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(code);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    setTimeout(() => {
      btn.textContent = 'Copy';
      btn.classList.remove('done');
    }, 1800);
  });
});

// ── Offer the right build ──────────────────────────────────────────────
// The WebGL renderer string is the only thing that tells Apple Silicon from
// Intel in Safari. A wrong or missing answer just leaves the generic note.
(() => {
  const note = document.querySelector('.hero-note');
  if (!note || !/Mac/.test(navigator.userAgent || '')) return;
  let arm = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) arm = /Apple (M\d|GPU)/i.test(String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)));
  } catch {
    /* leave the generic note */
  }
  if (arm === null) return;
  const which = arm ? 'arm64' : 'x64';
  const chip = arm ? 'Apple Silicon' : 'Intel';
  note.innerHTML =
    'Free and MIT licensed. This looks like an <strong>' + chip + '</strong> Mac, so take the <code>' +
    which + '</code> build. The app is unsigned, so read <a href="#install">the install steps</a> ' +
    'first: macOS needs one extra command.';
})();
