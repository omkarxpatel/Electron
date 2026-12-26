/**
 * Every setting's id, category, title and description, in one place. The
 * settings rows read their title and description from here and so does search,
 * so a row and its search hit cannot disagree.
 *
 * Import-free (`npm run check:spaces` runs it under plain node). Descriptions
 * say what changes for the listener, name any cost, and say when a change
 * applies if not at once. Choice rows (system capture, background visuals,
 * add to queue, install updates) hold a general line here; their per-option
 * hints stay in the row, after it.
 */

// ── Categories ────────────────────────────────────────────────────────────

export type CategoryId =
  | 'general'
  | 'audio'
  | 'visuals'
  | 'display'
  | 'performance'
  | 'spotify'
  | 'launcher'
  | 'about';

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  general: 'General',
  audio: 'Audio',
  visuals: 'Visuals',
  display: 'Lyrics & display',
  performance: 'Performance',
  spotify: 'Spotify',
  launcher: 'Launcher',
  about: 'About',
};

/** The line under each page's title in the sheet, saying what the page is for. */
export const CATEGORY_DESCRIPTIONS: Record<CategoryId, string> = {
  general: 'How the app sits on your Mac.',
  audio: 'How sound gets in, and what the app remembers about it.',
  visuals: 'What the visualizer draws and how it moves.',
  display: 'What shows around the visualizer.',
  performance: 'How hard the app works your Mac’s GPU.',
  spotify: 'Your account, and how songs you add reach Spotify.',
  launcher: 'Which tools have a card in Tools. Hiding one deletes nothing.',
  about: 'Version, updates, and where to send problems.',
};

// ── Entries ───────────────────────────────────────────────────────────────

export interface SettingEntry {
  id: string;
  category: CategoryId;
  title: string;
  /** Which style or group the row belongs to, for rows that share a title (Density). */
  context?: string;
  description: string;
}

export const SETTINGS: readonly SettingEntry[] = [
  // general
  {
    id: 'notchHud',
    category: 'general',
    title: 'Notch HUD',
    description: 'Music controls that hang from the notch. Hides the dock icon.',
  },
  {
    id: 'launchAtLogin',
    category: 'general',
    title: 'Launch at login',
    description: 'Start hidden in the menu bar when you log in',
  },
  {
    id: 'hideToMenuBar',
    category: 'general',
    title: 'Hide to menu bar',
    description: 'Hides the window and the dock icon. Audio, EQ and Spotify keep running.',
  },

  // audio
  {
    id: 'systemCapture',
    category: 'audio',
    title: 'System audio capture',
    description: 'How the app listens to what your Mac plays.',
  },
  {
    id: 'rememberTracks',
    category: 'audio',
    title: 'Remember how tracks sound',
    description:
      'Keeps each song’s tone, so AI Enhance corrects it from the first second next time. Stores no audio.',
  },
  {
    id: 'autoLevel',
    category: 'audio',
    title: 'Level-match tracks',
    description: 'Evens out loudness between songs it has heard in full. Needs Remember how tracks sound.',
  },
  {
    id: 'forgetTracks',
    category: 'audio',
    title: 'Forget everything',
    description: 'Clears what track memory has learned. Songs are measured again for their first 20 s.',
  },

  // visuals
  {
    id: 'visualStage',
    category: 'visuals',
    title: 'Change settings for',
    description:
      'There are two visualizers: the strip under the equalizer, and the full screen you get from Visuals only. Each has its own style and motion. Pick which one the settings below change.',
  },
  {
    id: 'resetLook',
    category: 'visuals',
    title: 'Reset visualizer',
    description:
      "Puts the picked visualizer's style and motion back to their defaults. The other visualizer, the colours and every other setting stay.",
  },
  {
    id: 'waveformStyle',
    category: 'visuals',
    title: 'Style',
    description: 'How the music is drawn. Some styles add their own controls below.',
  },
  {
    id: 'particleDensity',
    category: 'visuals',
    title: 'Density',
    context: 'Particles',
    description: 'How many particles, as a multiple of what fits the screen.',
  },
  {
    id: 'particleSize',
    category: 'visuals',
    title: 'Size',
    context: 'Particles',
    description: 'How big each particle is, without changing how many.',
  },
  {
    id: 'scopeDensity',
    category: 'visuals',
    title: 'Density',
    context: 'Scope, Expanse',
    description: 'How much of the waveform is plotted. Lower is sparser and lighter on the GPU.',
  },
  {
    id: 'scopeResolution',
    category: 'visuals',
    title: 'Resolution',
    context: 'Bloom, Nova',
    description: 'How smooth the outline is: faceted at the low end, smooth at the high end.',
  },
  {
    id: 'scopeAmbience',
    category: 'visuals',
    title: 'Ambience',
    description:
      'How bright the glow around the edges of the window is. 100% is the tuned level; 0 turns it off. Full screen only.',
  },
  {
    id: 'barWidth',
    category: 'visuals',
    title: 'Width',
    context: 'Bars',
    description: 'How wide each bar is.',
  },
  {
    id: 'barGap',
    category: 'visuals',
    title: 'Gap',
    context: 'Bars',
    description: 'The space between bars.',
  },
  {
    id: 'glow',
    category: 'visuals',
    title: 'Glow',
    description: 'How much the shapes glow. The higher it goes, the more GPU it costs.',
  },
  {
    id: 'trail',
    category: 'visuals',
    title: 'Motion trail',
    description: 'How long movement leaves a trail behind it. 0 is no trail.',
  },
  {
    id: 'sensitivity',
    category: 'visuals',
    title: 'Sensitivity',
    description: 'How strongly the visuals react to the music, as a straight multiplier.',
  },
  {
    id: 'autoGain',
    category: 'visuals',
    title: 'Auto level',
    description:
      'Evens loudness out song to song, so quiet tracks don’t disappear and loud ones don’t clip.',
  },
  {
    id: 'smoothing',
    category: 'visuals',
    title: 'Smoothing',
    description: 'How calm the motion is. Higher is smoother and slower to react.',
  },
  {
    id: 'spectralPosition',
    category: 'visuals',
    title: 'Spatial spectrum',
    description: 'Lows drive the left, highs drive the right',
  },
  {
    id: 'palette',
    category: 'visuals',
    title: 'Palette',
    description: 'The colours the visualizer and the app’s accents use.',
  },
  {
    id: 'customColors',
    category: 'visuals',
    title: 'Custom colours',
    description: 'The three colours of the Custom palette, from bass to treble. Click one to change it.',
  },
  {
    id: 'autoTint',
    category: 'visuals',
    title: 'Auto-tint from album art',
    description: 'Takes colours from the playing song’s cover instead of the palette above.',
  },

  // display
  {
    id: 'albumArtBackdrop',
    category: 'display',
    title: 'Album art backdrop',
    description: 'Blurred cover art behind the visualizer',
  },
  {
    id: 'showLyrics',
    category: 'display',
    title: 'Lyrics pane',
    description: 'Show synced lyrics in the Spotify column',
  },
  {
    id: 'kineticLyrics',
    category: 'display',
    title: 'Kinetic lyrics',
    description: 'Words light up as they\'re sung, in visuals-only mode and Stems',
  },

  // performance
  {
    id: 'qualityTier',
    category: 'performance',
    title: 'Quality',
    description: 'How sharp and smooth the visualizer draws. Lower saves battery and GPU.',
  },
  {
    id: 'backgroundVisuals',
    category: 'performance',
    title: 'While you’re in another app',
    description:
      'What the visuals do while another app is in front and this window is still on screen.',
  },

  // spotify
  {
    id: 'spotifyConnect',
    category: 'spotify',
    title: 'Connect',
    description: 'Sign in to Spotify to load your playlists and control what plays.',
  },
  {
    id: 'queueMode',
    category: 'spotify',
    title: 'Add to queue',
    description: 'Whether songs you add go straight into Spotify’s queue or wait in Up Next.',
  },
  {
    id: 'spotifyReconnect',
    category: 'spotify',
    title: 'Reconnect',
    description: 'Sign in again if playlists stop loading.',
  },
  {
    id: 'spotifySignOut',
    category: 'spotify',
    title: 'Sign out',
    description: 'Disconnects this account and clears its sign-in from this Mac.',
  },

  // launcher
  {
    id: 'showListen',
    category: 'launcher',
    title: 'Listen',
    description: 'Home: the EQ, AI Enhance, your library and lyrics. Always there.',
  },
  {
    id: 'hideDj',
    category: 'launcher',
    title: 'DJ',
    description:
      'Picks what plays next and mixes it in. Can’t be hidden while Auto DJ or a Learn run is on: their off switches are in DJ.',
  },
  {
    id: 'hideStems',
    category: 'launcher',
    title: 'Stems',
    description:
      'Splits songs into vocals, drums, bass and other as they play. Needs Apple Silicon and macOS 15.',
  },

  // about
  {
    id: 'checkUpdates',
    category: 'about',
    title: 'Check for updates',
    description: 'Looks for a newer version now.',
  },
  {
    id: 'autoInstall',
    category: 'about',
    title: 'Install updates automatically',
    description: 'Whether updates install themselves once nothing is playing, or ask first.',
  },
  {
    id: 'reportBug',
    category: 'about',
    title: 'Report a bug',
    description: 'Opens a pre-filled GitHub issue in your browser, with your app version already in it.',
  },
  {
    id: 'sendFeedback',
    category: 'about',
    title: 'Send feedback',
    description: 'Opens a pre-filled GitHub issue to suggest an idea.',
  },
  {
    id: 'resetDefaults',
    category: 'about',
    title: 'Reset to defaults',
    description:
      'Puts both visualizers, the palette, lyrics and display, track memory’s switches, background visuals, system audio capture and which tools show in Tools back to their defaults. Quality, the menu bar, Spotify and update choices stay, and so does what track memory has learned.',
  },
];

/** Throws on an unknown id: a typo in a row's id must fail loudly in dev, not render an empty row. */
export function settingById(id: string): SettingEntry {
  const e = SETTINGS.find((s) => s.id === id);
  if (!e) throw new Error(`Unknown setting id: ${id}`);
  return e;
}
