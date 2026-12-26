# Electron

> **An equalizer, visualizer and AI DJ for Spotify, on your Mac.**

[![Latest release](https://img.shields.io/github/v/release/omkarxpatel/Electron?label=latest&color=3cc8f0)](https://github.com/omkarxpatel/Electron/releases/latest)
[![macOS](https://img.shields.io/badge/macOS-11%2B-555?logo=apple)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-555)](#license)

Electron runs your Mac's audio through its own equalizer, tunes it to whatever is playing, and draws the music as it goes. Its AI DJ can also pick the next song from your Spotify playlist, mix into it, and tell you why it chose it.

Everything runs on your Mac: no servers, no accounts, no telemetry. You bring your own Spotify Client ID.

<img alt="The main window: the 31-band EQ with AI Enhance's curve over the measured spectrum, the tone knobs and output meter, a playlist with synced lyrics, and the particle visualizer" src="docs/media/hero.png" />

> The **[product site](https://omkarxpatel.github.io/Electron/)** has the same thing with video.

---

## Contents

- [What it does](#what-it-does)
  - [AI Enhance](#ai-enhance)
  - [The AI DJ](#the-ai-dj)
  - [Visuals](#visuals)
  - [The notch panel](#the-notch-panel)
  - [Stems](#stems)
  - [The rest of a music player](#the-rest-of-a-music-player)
- [Install](#install)
- [First-run setup](#first-run-setup)
- [Updates](#updates)
- [Troubleshooting](#troubleshooting)
- [Shortcuts](#shortcuts)
- [For developers](#for-developers)
- [License](#license)

---

## What it does

### AI Enhance

With AI Enhance on, the app measures the balance of the song that's playing and moves the EQ toward a target curve, so you don't have to set one for every track.

- **A target to aim for.** Auto picks from what it hears, or you choose Reference, Electronic, Acoustic, Vocal or Rock.
- **Steady or Live.** Steady settles on a curve over about 20 seconds. Live follows the song section by section (a 1.5-second window).
- **Track memory.** A song you've heard before is corrected from its first beat. Clear it under Settings, Track memory.
- **Level-match tracks.** Evens out loudness between songs you've heard, using BS.1770, the standard the streaming services normalise with.
- **Auto effects.** Lets the enhancer widen narrow mixes and add a bass exciter where a speaker can't reach the low end. The knobs glow when it moves them. Reverb stays manual: nothing measurable says a finished master wants it.
- **Quiet listening.** Lifts the lows and highs your ears lose at low volume. You switch it on, because playback level can't be measured from the signal.
- **Band locks.** Lock any band and the AI works around your value.
- **RAW.** Click the app's name in the top bar to drop the EQ, enhancer and effects out at once and hear the input exactly as it arrives. Click again to bring them back.

The manual tools are all still there:

- A 10, 15 or 31-band EQ at ±12 dB per band, with Flat, Bass, Vocal, Loudness and Rock presets.
- Multi-band select: click band labels, or drag across them, then move one slider to move them all.
- Bass, Mid and Treble knobs, a ±12 dB preamp, and L/R balance.
- Volume to 250%. It's a literal multiplier, so 200% is twice as loud.
- Stereo width, exciter and reverb.
- Output meters in dBFS with peak hold. The top segments turn white past 0 dBFS, where macOS starts clipping.

### The AI DJ

<img alt="The expanded DJ view: Rendezvous playing with three by Cult Member up next and a fit score of 64, the AI DJ speaking its line, a live plot of the AI's EQ over the music, and the reasons for the pick on the right" src="docs/media/dj-stage.jpg" />

Open **Tools** in the top bar (or press `Cmd+2` by default), choose **DJ**, and turn on **Auto DJ**. Point it at a playlist or a folder, and:

- **It picks.** About 20 seconds into each song it ranks what could play next against what's playing: key counts 40%, tempo 40% and energy 20%. It shows its pick with the reasons in plain words: *"Not a clean match, but 11A, same key, and a big step, 18 BPM up."*
- **It waits for you.** Half a minute before the end it hands the song to Spotify. Until then you can swap it or pick one of the runners-up. It never repeats a song in a session.
- **It mixes.** Each pair gets the changeover that suits it, or you choose:
  - **Echo**: the last bar repeats on the beat under the next song, when the tempos are close.
  - **Filter**: the bass drains out first, so clashing keys never overlap.
  - **Fade**: one song falls as the next rises.
  - A straight cut, if you'd rather.

  Turn crossfade off in Spotify first: the DJ does its own.
- **It talks.** At the changeover the DJ names the next song over the end of the current one, with the music dipped under its voice: *"Next, Rendezvous by RÜFÜS DU SOL: same key, a big step, 18 BPM up."* The voice follows your Mac's volume, and a small robot in the DJ view talks along with it.
- **It takes direction.** Type "something chill", "pick up the energy" or "keep it in this key". It says what it understood, and when it didn't.
- **You can play along.** Between the two songs, a timeline shows what is about to happen to the sound at the changeover. Under it, **Mix now** starts the changeover straight away; **Echo** and **Filter** work while you hold them; **Low**, **Mid** and **High** take that part of the sound out until you press again, and bring it back with the next song. Leave them alone and the DJ works the same buttons at the end of the song, so you can watch what it does. Take hold of one mid-changeover and that one is yours.

A few more things about how it works:

- **It learns by listening.** Spotify stopped publishing key and tempo in 2024, so the app measures them itself as songs play, and every list says how many of its songs it has heard. **Learn playlists** plays a short, muted slice of each song in the playlists you choose, so the DJ knows them ahead of time. Those plays show up in your Spotify listening history.
- **Your queue comes first.** Songs you queue go into the app's own **Up Next**, which you can reorder and edit, because Spotify's queue can only be added to. Each song reaches Spotify just before it plays, and skipping keeps to your list. Auto DJ picks again once Up Next is empty.
- **The key wheel** places the playing song, the pick and the runners-up on the Camelot wheel, so you can see why one fits and another doesn't. Click one to choose it.
- **The DJ has its own screen** under the top bar, with the player controls inside it and the visualizer along the bottom. `Esc` or **Tools → Listen** goes back.
- **What the AI is doing** is drawn live under the two songs: AI Enhance's EQ over the music's spectrum, the stereo width and exciter, and the filter, echo and voice dip during a changeover.

### Visuals

- **15 styles:** Spectrum, Ribbon, Radial, Dots, Mirror, Bars, Line, Filled, Particles, Silk, Scope, Bloom, Ripples, Expanse and Nova.
- **16 palettes** plus a custom colour, each re-theming the whole interface.
- **Auto-tint from album art.** The app takes its colours from the current cover, and the album backdrop dissolves from one cover to the next as tracks change.
- **Full screen.** The visuals get the whole window, with the synced lyrics underneath, lighting up word by word as they're sung.
- **Controls:** glow, motion trail, sensitivity and smoothing.

<img alt="The bar visualizer in the ember palette" src="docs/media/visualizer-bars.png" />

| Radial, cyberpunk | Silk, ocean |
|---|---|
| <img alt="The radial visualizer in the cyberpunk palette" src="docs/media/visualizer-radial.png" /> | <img alt="The silk visualizer in the ocean palette" src="docs/media/visualizer-silk.png" /> |

Above: Bars, in ember.

### The notch panel

<img alt="The notch panel open: album art, track and artist, the current lyric line, a scrubber and transport controls" src="docs/media/notch-expanded.png" />

Move the pointer to your MacBook's notch and a panel drops down with the artwork, the current lyric line, a scrubber and the transport. At rest it shows only a thumbnail and a few level bars either side of the camera. It goes away when nothing is playing. No notch? It sits at the top centre of the screen and sizes itself to your menu bar.

**It hides your Dock icon, and that's not a bug.** With the panel on, the app runs from the menu bar only: no Dock icon and no Cmd+Tab entry. macOS only lets a window float over another app's full-screen space if the app is a background accessory, and giving up the Dock icon is how an app becomes one. Reopen the window from the menu bar icon. Turning the panel off under **Settings → Notch HUD** brings the Dock icon and Cmd+Tab back straight away.

### Stems

Open **Tools** and choose **Stems** (or press `Cmd+3` by default) and the song splits into drums, bass, vocals and everything else as it plays. Each part gets a level slider, solo and mute, a lane that scrolls with the music and its own layer in one spectrum. Beside the spectrum, one stage shows all the parts together as clouds of dots, placed across by stereo position and up from low sounds at the bottom to high at the top, and spread as wide as each part sounds. **Esc**, or **Tools → Listen**, brings the normal sound straight back.

- **It runs on your Mac.** The separation is HT-Demucs, Meta's open-source model, run through Core ML. The first time you open Stems, the app downloads the model: 287 MB, once. After that it needs about 850 MB of disk, the model plus the cache macOS builds the first time it loads it. Nothing about the music leaves your Mac.
- **The sound runs a few seconds late.** Separating needs a few seconds of music in hand, so while Stems is open you hear everything that far behind Spotify. Lyrics, the progress bar, the artwork and the title follow what you hear. Play, pause and skip still reach Spotify straight away; you hear them a few seconds later.
- **It needs Apple Silicon and macOS 15 or later.** Its card in Tools is hidden on anything else.
- **Auto DJ, Mix now and Learn playlists** are unavailable while Stems is open, and the Stems card in Tools waits for a mix already under way to finish.

### The rest of a music player

- **Spotify:**
  - Playlists, saved albums, search, artist and album pages.
  - Synced lyrics, and your listening stats.
  - A right-click menu on every song.
  - Playlist editing, including removing one copy of a song that's in there twice.
- **Folders.** Spotify's API has no folders, so the app keeps its own. **Import from Spotify** reads the ones you already made from the Spotify desktop app on this Mac.
- **Any output.** Send the processed sound to any speaker or headphones, whatever the macOS default is.
  - While Live is on, the app holds that device at full volume so your Mac's volume slider has its whole range. It restores the device's volume when you quit.
  - When your headphones reconnect, the sound goes back to them.
- **Battery:**
  - Rendering stops when the window is covered, on another desktop or minimized. A Performance setting decides what happens while the window is still visible behind another app.
  - The visualizer runs off the main thread, and the app picks a quality tier for your Mac on first run.
- **Privacy.** The only network calls are to Spotify, the lyrics sites (lrclib.net and lyrics.ovh), and GitHub, for updates and the one-time Stems model download. Your sign-in stays on your Mac.

---

## Install

1. **Download the latest `.dmg`** from the [Releases page](https://github.com/omkarxpatel/Electron/releases/latest):
   - `Electron-x.y.z-arm64.dmg` for Apple Silicon (any M-series chip)
   - `Electron-x.y.z-x64.dmg` for Intel Macs
2. **Open the DMG and drag `Electron` into your Downloads folder**, not Applications yet.
3. **Clear the quarantine flag, then move it.** Otherwise macOS says *"Electron is damaged and can't be opened."* It isn't. The app is unsigned, because Apple's developer program costs $99 a year and this is a free tool. macOS flags anything a browser downloads, and for an unsigned app it calls that flag "damaged". Run:

   ```sh
   xattr -cr ~/Downloads/Electron.app
   mv ~/Downloads/Electron.app /Applications/
   open /Applications/Electron.app
   ```

That's the whole install. You only do this once: updates install themselves after that.

**Already moved it to Applications?** Then `xattr` fails with `Operation not permitted`, because recent macOS protects `/Applications` from Terminal. Move it out, clear it, and move it back:

```sh
mv /Applications/Electron.app ~/Desktop/
xattr -cr ~/Desktop/Electron.app
mv ~/Desktop/Electron.app /Applications/
```

Or grant Terminal access under **System Settings → Privacy & Security → App Management**, restart Terminal, and run `xattr -cr` in place.

---

## First-run setup

The visuals work straight away. The EQ needs BlackHole, and the DJ needs Spotify.

### 1. Microphone permission

macOS hides the names of audio devices from apps without microphone access, even if you never use a microphone, so the app can't list BlackHole without it. Allow it when asked, or later under **System Settings → Privacy & Security → Microphone**.

### 2. BlackHole 2ch

BlackHole is a free virtual audio device. It lets the app take in your Mac's sound and send the processed version to your speakers. Without it the app can only visualize, because playing its output would feed back into its input.

```sh
brew install blackhole-2ch
```

Or use the installer from [existential.audio/blackhole](https://existential.audio/blackhole/).

1. **Restart your Mac once** so it picks up the driver.
2. Set **System Settings → Sound → Output** to **BlackHole 2ch**. Your Mac goes silent; that's expected.
3. In the routing pill in the top bar:
   - **Audio source:** BlackHole 2ch. It's picked for you if it's installed.
   - **Output device:** your real speakers or headphones. Never BlackHole.

**No BlackHole?** The **System Audio** button in the routing pill captures through macOS ScreenCaptureKit instead, after asking for Screen Recording permission. The visuals work, but Live mode tends to feed back. Install BlackHole if you want the EQ and the DJ's mixing to reach your ears.

### 3. Spotify Client ID

Free, about two minutes, once per Mac. A Spotify **Premium** account is needed for playback control; that's Spotify's rule for its API.

1. Sign in at [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) and click **Create app**. Any name and description will do.
2. Under **Settings → Edit**, add this Redirect URI exactly:

   ```
   http://127.0.0.1:8888/callback
   ```

   It must be `127.0.0.1`, not `localhost`: Spotify stopped accepting localhost in 2024.
3. Tick **Web API**, save, and copy the **Client ID**.
4. Paste it into the app's onboarding screen, click **Connect to Spotify**, and approve it in your browser.

---

## Updates

The app checks on launch and every 30 minutes, and installs updates itself.

- **Fixes** download quietly. They're applied when you quit, or once the Mac has been left alone for ten minutes with nothing playing through the app.
- **Anything that adds or changes a feature** asks first and shows you what's in it: install now, install when you quit, or skip that version. A skipped version stays skipped.
- **Install updates automatically** in Settings lets those install themselves too, as soon as nothing is playing.

Each update is downloaded from the GitHub release, checked against its SHA-512, and swapped in with a rollback if the copy fails. Your settings, EQ curves, song memory and Spotify sign-in live in `~/Library/Application Support/Electron`, separate from the app, so updates keep them.

To uninstall, drag the app to the Trash. To remove your settings too, run `rm -rf ~/Library/Application\ Support/Electron`. BlackHole is separate: `brew uninstall blackhole-2ch`, then set your Mac's output back to your speakers.

---

## Troubleshooting

### Live is on but there's no sound

Work down this list in order.

1. **Is anything playing?** Turn Live off. If you hear the music normally, audio is reaching macOS.
2. **Your Mac's output.** If the app's source is BlackHole, macOS output *must* be BlackHole 2ch. Silent speakers are expected.
3. **The app's Output device** must be a real output: AirPods, headphones, MacBook speakers. Never BlackHole. Avoid "System default" here: if macOS is on BlackHole, so is that.
4. **Is Live actually on?** Without it the app only visualizes, and your audio plays wherever macOS sends it.
5. **Still nothing?** Hover the logo at the top left and click it to reload the app. Your settings, sign-in and input device come back with it. On System Audio, press System Audio again afterwards.

The app reconnects by itself when a device leaves and comes back, and retries an input that stops responding after sitting idle. Its message says when it is doing so.

### It's quieter than playing normally

At 100% the app's chain matches direct playback, and your Mac's volume slider is your volume.

- While Live is on, the app holds your output device at full volume, so the slider has its whole range.
- The app's **Volume** knob goes to 250% and is a literal multiplier. The **Preamp** adds up to 12 dB before the EQ.
- Loud modern masters clip past about 150%. That's the digital ceiling, not a fault. Quiet classical, podcasts and older recordings take 200% happily.

### Other problems

**A loud whine or echo.** The output and input are the same device. With BlackHole as the source, the output must be your real speakers or headphones. The app greys out pairs that would feed back.

**The DJ calls a song "unmeasured", or has few songs to choose from.** It only ranks songs it has heard. Play the playlist through once with AI Enhance on, or use **Learn playlists**.

**"Electron is damaged and can't be opened."** Expected on first launch: see [Install](#install). Right-click → Open no longer works around this on macOS 15 and later.

**My Dock icon disappeared.** The notch panel is on. See [The notch panel](#the-notch-panel).

**Spotify won't connect.**
- The Redirect URI must be exactly `http://127.0.0.1:8888/callback`.
- Port 8888 must be free.
- If the browser opens but never comes back to the app, the URI is wrong: compare it character by character.

**The device list is empty, or System Audio does nothing.** macOS is waiting on a permission without saying so: Microphone for the device list, Screen Recording for System Audio. Enable `Electron` under **System Settings → Privacy & Security**, then try again.

**The window opened but I can't see it.** Use the menu bar icon, or Cmd+Tab. With the notch panel on there is no Cmd+Tab entry, so the menu bar icon is the way in.

Still stuck? [Open an issue](https://github.com/omkarxpatel/Electron/issues) with your macOS version, your Mac's chip, and what you expected to happen.

---

## Shortcuts

| Action | Result |
|---|---|
| `Space` | Play / pause |
| `←` / `→` | Previous / next song. Back restarts the song if you're a few seconds in; press it twice to go back. |
| `Esc` | Leave the Stems screen or the DJ screen, or clear an EQ band selection |
| `Cmd+Shift+P` | Performance overlay |
| Click a band's frequency label | Add it to a multi-band selection |
| Drag across band labels | Range-select bands |
| Drag a selected band | Move every selected band by the same amount |
| Drag the EQ response curve | Pan the frequency / dB window; double-click to reset |
| Drag a knob vertically | Adjust it; Shift for fine control, double-click to reset |
| Right-click a song | Add to a playlist or the queue, go to its album or artist, copy its link |

---

## For developers

```sh
git clone https://github.com/omkarxpatel/Electron.git
cd Electron
npm install
npm run dev            # Vite + Electron with hot reload
npm run build          # DMG into release/
npm run build:unpack   # unpacked .app, faster to iterate on
```

An app you build yourself isn't quarantined, so there's no `xattr` step.

**Stack:**
- Electron 33, React 19, TypeScript 5.7 (strict) and Vite 6.
- The Web Audio API for the signal chain: biquad EQ, enhancer shelves, effects, limiter, and worklets for BS.1770 loudness and onset detection.
- The Spotify Web API with PKCE OAuth.
- Four small Swift helpers in `build/helpers/` for what only Core Audio, CGWindowList and Core ML can do: setting the volume of a device that isn't the default, capturing system audio through a Core Audio process tap, telling whether the window is covered, and separating a song into stems with HT-Demucs.
- No state library: hook-based stores under `src/state/`, persisted to `localStorage`.

**There is no unit-test suite.** `npm run typecheck` must be clean. Targeted checks guard the parts where a bug is silent:

| Script | Guards |
|---|---|
| `check:enhancer` | AI Enhance's target curves and filter solver, the BS.1770 meter, key and tempo detection, DJ scoring and Auto DJ timing |
| `check:loudness-tap` | Measurements actually arrive through the real worklets, and the Mac-volume compensation lands on what's measured, never on what you hear |
| `check:quality` | Frame-rate caps and quality-tier detection |
| `check:devices` | Devices leaving and coming back |
| `check:presence` | Whether the window counts as seen |
| `check:contrast` | WCAG contrast of album-derived accents |
| `check:notch` | The notch panel's show and hide logic |
| `check:folders` | Reading Spotify's local folder cache |
| `check:stems` | The Stems screen: its timing maths, the `avstems` helper's protocol, separation quality on Apple Loops mixes, the stem player's timing, and the model download. Run `npm run check:stems -- --fetch-model` once first to cache the model (287 MB) |
| `check:sink-volume` | Raising the output device's volume and putting it back. **Audible**: it holds your default output at 100% while it runs |

**Releases** are tag-driven:
1. Bump `version` in `package.json`.
2. Add a `CHANGELOG.md` section headed `## x.y.z (silent)` for fixes, or `## x.y.z (prompt)` for anything a user should be asked about.
3. Push a `vx.y.z` tag. GitHub Actions builds arm64 and x64, uploads them, and runs `scripts/verify-release.mjs` against the published release.

---

## License

MIT. See [LICENSE](LICENSE).
