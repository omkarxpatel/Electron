/*
 * Every image and video the README and the product site show, what makes
 * it, and which source it depends on. `npm run demos:check` reads this to
 * tell a session which media its change made stale; `npm run demos` re-shoots
 * them.
 *
 * Tracks:
 *   auto    made by `npm run demos` from the made-up library. Any session
 *           can run it: muted, off screen, no account, no devices touched.
 *   real    made from Omkar's own running app by `npm run demos:real`. A
 *           session never runs it; it asks him.
 *   manual  cut by hand from a recording. Listed so a change still flags it.
 *
 * `watch` is deliberately the screens a shot shows, not everything it could
 * conceivably depend on. A watch list that matches every commit trains
 * sessions to ignore the reminder, which is the failure this whole workflow
 * exists to fix.
 */

// The main window: everything a full-window shot or the tour shows. The
// enhancer is here because every one of them shows the EQ curve it draws.
// The spaces model and the settings catalogue are here because the top bar's
// Tools cards and every line in the Settings sheet come from them, not from
// src/components: without them, rewording a setting or a card left the tour
// showing the old text with nothing flagging it.
const MAIN_WINDOW = [
  'src/App.tsx', 'src/App.css', 'src/index.css',
  'src/components/**', 'src/visualizers/**', 'src/lyrics/**',
  'src/spaces/**', 'src/settings/**',
  'src/audio/useAiEnhancer.ts', 'src/audio/enhanceProfiles.ts',
];
const NOTCH = ['src/notch/**', 'notch.html', 'src/components/NotchBridge.tsx'];
const DJ = ['src/dj/**', 'src/components/Dj*'];
// The demo machinery itself: changing the preset or the fixtures changes
// every automatic shot.
const DEMO = ['scripts/demos/**', 'scripts/capture/**', 'scripts/capture.mjs'];

export const SHOTS = [
  {
    name: 'app-tour',
    track: 'auto',
    files: ['docs/media/app-tour.mp4', 'docs/media/app-tour-poster.jpg'],
    scenes: ['app-tour', 'app-tour-notch'],
    usedBy: ['docs/index.html'],
    watch: [...MAIN_WINDOW, ...NOTCH, ...DJ, ...DEMO],
    // The poster is the frame the site shows before the video plays.
    poster: { from: 'docs/media/app-tour.mp4', to: 'docs/media/app-tour-poster.jpg', at: 2.5 },
  },
  {
    name: 'hero',
    track: 'auto',
    files: ['docs/media/hero.png', 'docs/media/hero.jpg'],
    scenes: ['hero'],
    usedBy: ['README.md', 'docs/index.html'],
    watch: [...MAIN_WINDOW, ...DEMO],
    // The site's copy, made from the README's. 2000 wide, which docs/index.html
    // states on its <img>; change both together.
    jpeg: { from: 'docs/media/hero.png', to: 'docs/media/hero.jpg', width: 2000 },
  },
  {
    name: 'visualizer-bars',
    track: 'auto',
    files: ['docs/media/visualizer-bars.png'],
    scenes: ['visualizer-bars'],
    usedBy: ['README.md', 'docs/index.html'],
    watch: [...MAIN_WINDOW, ...DEMO],
  },
  {
    name: 'visualizer-radial',
    track: 'auto',
    files: ['docs/media/visualizer-radial.png'],
    scenes: ['visualizer-radial'],
    usedBy: ['README.md', 'docs/index.html'],
    watch: [...MAIN_WINDOW, ...DEMO],
  },
  {
    name: 'visualizer-silk',
    track: 'auto',
    files: ['docs/media/visualizer-silk.png'],
    scenes: ['visualizer-silk'],
    usedBy: ['README.md', 'docs/index.html'],
    watch: [...MAIN_WINDOW, ...DEMO],
  },
  {
    name: 'notch-expanded',
    track: 'auto',
    files: ['docs/media/notch-expanded.png'],
    scenes: ['notch-expanded'],
    usedBy: ['README.md', 'docs/index.html'],
    watch: [...NOTCH, ...DEMO],
  },
  {
    name: 'notch-idle',
    track: 'auto',
    files: ['docs/media/notch-idle.png'],
    scenes: ['notch-idle'],
    usedBy: ['docs/index.html'],
    watch: [...NOTCH, ...DEMO],
  },
  {
    name: 'dj-stage',
    track: 'real',
    files: ['docs/media/dj-stage.jpg'],
    usedBy: ['README.md', 'docs/index.html'],
    watch: DJ,
  },
  {
    name: 'dj-ai',
    track: 'real',
    files: ['docs/media/dj-ai.jpg'],
    usedBy: ['docs/index.html'],
    watch: DJ,
  },
  {
    name: 'dj-mix',
    track: 'manual',
    files: ['docs/media/dj-mix.mp4', 'docs/media/dj-mix-poster.jpg'],
    usedBy: ['docs/index.html'],
    watch: ['src/dj/transitions.ts', 'src/dj/seam.ts', 'src/dj/useDjVoice.ts'],
  },
];

/** Minimal glob: `**` spans directories, `*` stays within one. */
export function matches(glob, file) {
  const re = new RegExp(
    '^' +
      glob
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '\u0000')
        .replace(/\*/g, '[^/]*')
        .replace(/\u0000/g, '.*') +
      '$',
  );
  return re.test(file);
}

/** Shots whose watched source appears in `changed`, with the files that matched. */
export function affected(changed) {
  const out = [];
  for (const shot of SHOTS) {
    const hits = changed.filter((f) => shot.watch.some((g) => matches(g, f)));
    if (!hits.length) continue;
    // Media already updated in the same change counts as done.
    const refreshed = shot.files.some((f) => changed.includes(f));
    out.push({ shot, hits, refreshed });
  }
  return out;
}
