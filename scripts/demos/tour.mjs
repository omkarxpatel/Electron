/*
 * The tour video (docs/media/app-tour.mp4): a list of chapters, each a
 * caption and the actions that show it. Change the tour here.
 *
 * Actions run in order, in the page, through scripts/demos/tour-engine.js:
 *   { do: 'caption', text }           show a caption pill ('' hides it)
 *   { do: 'click' | 'dblclick' | 'move' | 'hover', target, ms? }
 *   { do: 'park', x?, y? }            move the pointer out of the way
 *   { do: 'key', key }                a keydown, e.g. Escape
 *   { do: 'zoom', target, scale, ms? } push in on a target (or several);
 *                                     { do: 'zoom', scale: 1 } pulls back
 *   { do: 'wait', ms }
 * A target is a selector, or { sel, text, nth } to pick by visible text.
 *
 * Selectors are the app's own class names and aria-labels. When the UI
 * changes and one stops matching, the capture names the action that failed.
 */

const style = (name) => [
  { do: 'click', target: { sel: 'button', text: name }, ms: 450 },
  { do: 'wait', ms: 1900 },
];

export const TOUR = [
  {
    caption: 'Main screen',
    actions: [
      { do: 'park', x: 0.58, y: 0.5, ms: 10 },
      { do: 'wait', ms: 1200 },
      { do: 'move', target: '.eq-ai-profile-chip.is-active', ms: 900 },
      { do: 'wait', ms: 900 },
      { do: 'move', target: { sel: '.sp-track-row', nth: 2 }, ms: 900 },
      { do: 'wait', ms: 1400 },
    ],
  },
  {
    caption: 'Switch playlists',
    actions: [
      { do: 'click', target: '[aria-label="Open Spotify library"]' },
      { do: 'wait', ms: 1100 },
      { do: 'click', target: { sel: '.sp-library-tile', text: 'Weekend Warmup' } },
      { do: 'wait', ms: 1500 },
      { do: 'dblclick', target: { sel: '.sp-track-row', nth: 1 } },
      { do: 'wait', ms: 2600 },
    ],
  },
  {
    // Enhance off and on again, so the faders drop to flat and then glide
    // back into the curve it draws for this song. That curve is at most a few
    // dB (the enhancer caps every band near ±3), so the camera pushes in on
    // the faders for it. See `tone` in preset.mjs for why the mix is mastered
    // the way it is.
    caption: 'AI Enhance tunes the EQ to the song',
    actions: [
      { do: 'zoom', target: ['.eq-bands', '.eq-side-column'], scale: 1.3, ms: 900 },
      { do: 'click', target: '.eq-preset-chip-ai' },
      { do: 'park', x: 0.5, y: 0.93, ms: 600 },
      { do: 'wait', ms: 1300 },
      { do: 'click', target: '.eq-preset-chip-ai' },
      { do: 'park', x: 0.5, y: 0.93, ms: 600 },
      { do: 'wait', ms: 3000 },
      { do: 'zoom', scale: 1, ms: 800 },
    ],
  },
  {
    caption: 'Fifteen visualizers',
    actions: [
      { do: 'click', target: '[aria-label="Settings"]' },
      { do: 'wait', ms: 700 },
      ...style('Radial'),
      ...style('Silk'),
      ...style('Nova'),
      ...style('Particles'),
      { do: 'click', target: '[aria-label="Close settings"]' },
      { do: 'wait', ms: 500 },
    ],
  },
  {
    caption: 'Full-screen visuals, with the lyrics',
    actions: [
      // Tune and Expand fade in on :hover or :focus-within of the strip. The
      // drawn pointer is an overlay and never triggers :hover, so the pointer
      // travels to Expand and focus reveals the pair, then the click lands.
      { do: 'move', target: '[aria-label="Visuals only"]', ms: 900 },
      { do: 'focus', target: '[aria-label="Visuals only"]' },
      { do: 'wait', ms: 500 },
      { do: 'click', target: '[aria-label="Visuals only"]' },
      { do: 'park', x: 0.8, y: 0.85 },
      { do: 'wait', ms: 4200 },
      { do: 'click', target: { sel: '.immersive-chip', text: 'Exit visuals' } },
      { do: 'wait', ms: 900 },
    ],
  },
  {
    caption: 'The AI DJ picks what plays next',
    actions: [
      { do: 'click', target: '[aria-label="Tools"]' },
      { do: 'wait', ms: 700 },
      { do: 'click', target: '[data-tool="dj"]' },
      { do: 'park', x: 0.5, y: 0.8 },
      { do: 'wait', ms: 3800 },
    ],
  },
];

// Recorded separately on the notch page, over a blurred last frame of the
// tour, and appended to it (see `app-tour-notch` in scripts/capture.mjs).
// `send` is handled by the harness: the panel opens when main says so.
export const NOTCH_CHAPTER = {
  caption: 'Controls in the notch',
  // Below the panel, which opens down from the top edge.
  captionTop: 460,
  actions: [
    { do: 'park', x: 0.5, y: 0.55, ms: 10 },
    { do: 'wait', ms: 900 },
    { do: 'park', x: 0.5, y: 0.02, ms: 900 },
    { do: 'send', channel: 'notch:expanded', payload: true },
    { do: 'wait', ms: 1200 },
    { do: 'park', x: 0.52, y: 0.2, ms: 700 },
    { do: 'wait', ms: 2600 },
  ],
};
