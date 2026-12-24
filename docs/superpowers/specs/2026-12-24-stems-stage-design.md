# Stems screen: a stereo stage beside the spectrum — design

Date: 2026-12-24. Omkar approved it in chat ("go ahead, subagent driven please") after seeing the
mock-up artifact "Stems screen options".

## Intent

Omkar said separation "works super duper well" but the screen "feels not full". In the mock-up he
liked the stereo stage. He found the separation spectrogram "a bit weird looking" and asked for
"spectrum on left and stereo stage on right". Earlier he asked that "the lyrics pane doesnt need to
be there if theres no lyrics".

## Goals

1. **The big panel.** Today's four-part spectrum sits on the left (2fr) and a new stereo stage on
   the right (1fr), replacing the full-width spectrum box.
2. **The stereo stage, from real stem audio.** For each part and frequency band:
   - across is pan, from left to right;
   - up is frequency, on a log scale;
   - horizontal spread is width (how unrelated the two channels are);
   - dot count and brightness are level.

   Each part's name sits at its centroid. A part at gain 0 (muted, or not soloed while another part
   is) is not drawn, as in the spectrum.
3. **Lyric space.** The space reserved for the lyric closes up when the heard track has no synced
   lyrics, or when lyrics are switched off.
4. **Row meters.** The meters use the lanes' dB scale (−48 dB floor), read the newest 100 ms rather
   than the newest 10 ms, and get a short peak hold.
5. **Capture compensation.** Every Stems visual adds back `captureCompensationDb` on the measuring
   side: the stage, meters, lanes and spectrum. CLAUDE.md requires this. Today all four read low
   below full Mac volume (32 dB low at 50%).

## Non-goals

- **Other mock-up options.** The song map, lyrics on the vocal lane, stem visual and drum pattern
  come later, if Omkar asks for them.
- **The separation spectrogram.** Dropped.
- **Sub-part labels** (Kick, Snare, Hats, Pads, Arp). They would need a classifier, which means
  guessing. The drums still separate by height, with the kick low and the hats high.

## Anti-goals

- **Anything that changes what is heard.** The stage's taps are leaves, and compensation never
  enters the audio graph.
- **Reworking the spectrum's look.** Only its box width and its compensation change.
- **Made-up data.** Every dot comes from the stems' own channels.

## Approaches considered for the stage's data

- **A. The player reports left and right levels per part with its envelopes.** This is what the
  mock-up's text said. It gives one pan and one width per part, and the brightness comes from the
  existing analysers. It is cheap, but every frequency of a part shares one position, so the hats
  can never lean away from the kick.
- **B. Per-band analysis from leaf analysers (chosen).** Each stem output gets a mid analyser, plus
  a `ChannelSplitterNode` feeding a left and a right analyser. That gives a pan and a width for
  every band, with no worklet change. On Electron 33.4.11 a splitter chain hears each channel
  exactly, whether attached before a render or during one. A scratch spike measured this, and
  check:stems part D asserts it on the real player.
- **C. The worklet computes banded stereo figures on the audio thread.** Rejected: it adds
  audio-thread CPU and complexity and shows nothing B does not.

## Measurement

For band b of part p, take PL, PR and PM: the sums of linear power over the band's bins. They come
from the left, right and mid analysers, which all have the same settings (fftSize 4096, smoothing
0.7).

- power = (PL + PR) / 2
- level dB = 10·log10(power) + 20·log10(gain) + captureCompensationDb
- pan = (PR − PL) / (PR + PL), so −1 is hard left
- ρ = (2·PM − (PL + PR) / 2) / √(PL·PR), clamped to [−1, 1]
- spread = (1 − ρ) / 2. This is 0 for a point source, wherever it is panned. It is 0.5 when left
  and right are unrelated, and 1 when they are in opposite phase.
- A band whose quieter side is 60 dB or more below the louder counts as a point source: spread 0.
- **Bands.** There are 12 per octave from 30 Hz to 16 kHz, merged where needed so each band holds
  at least one FFT bin.

## Lyric space

The space stays reserved while lyrics are shown and the heard track's synced lyrics are loading or
present. Otherwise the screen's bottom padding drops to 18 px.

Since 1.6.3, ImmersiveLyrics renders nothing when there is no line, so the fix is only the padding.
Kinetic lyrics scale the line to 1.08 from its bottom edge, into the 12 px gap. The reserved
formula stays exactly as it is.

## Left to the builder

- The dot and glow styling, and the floor and top dB constants, tuned by screenshot against
  synthetic stems.
- How labels avoid colliding.

## Release

The work ships as 1.6.4, class `prompt`, since it is new UI and changes how existing visuals
behave.
