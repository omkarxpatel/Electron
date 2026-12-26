import type {
  ResolvedSettings,
  SharedSettings,
  StageKey,
  VisualProfile,
  WaveformStyle,
} from '../../state/settings';
import {
  PaletteSwatches,
  Segmented,
  SettingButton,
  SettingGroup,
  SettingRow,
  SettingSlider,
  StyleTiles,
  Switch,
} from './controls';
import { settingById } from '../../settings/catalog';
import type { Palette } from '../../visualizers/palettes';
import { StylePreview } from './StylePreview';

// ── Styles ────────────────────────────────────────────────────────────────

/** Every style, in the order the tiles show them. The labels are what the demo
 *  tour clicks by text, so `lissajous` stays "Scope" and `crystal` "Bloom". */
const STYLE_OPTIONS: { id: WaveformStyle; label: string }[] = [
  { id: 'spectrum', label: 'Spectrum' },
  { id: 'ribbon', label: 'Ribbon' },
  { id: 'radial', label: 'Radial' },
  { id: 'mirror', label: 'Mirror' },
  { id: 'bars', label: 'Bars' },
  { id: 'line', label: 'Line' },
  { id: 'filled', label: 'Filled' },
  { id: 'particles', label: 'Particles' },
  { id: 'silk', label: 'Silk' },
  { id: 'lissajous', label: 'Scope' },
  { id: 'crystal', label: 'Bloom' },
  { id: 'ripples', label: 'Ripples' },
  { id: 'expanse', label: 'Expanse' },
  { id: 'nova', label: 'Nova' },
];

const BAR_STYLES = new Set<WaveformStyle>(['bars', 'mirror', 'dots', 'spectrum']);
/** The four styles that share scopeDensity and scopeAmbience: the two radial
 *  ones and the two full-stage copies of them. */
const RADIAL_STYLES = new Set<WaveformStyle>(['lissajous', 'crystal', 'expanse', 'nova']);
/** The two whose figure is a closed curve, where the density slider reads as
 *  resolution rather than as how much of the trace is plotted. */
const CURVE_STYLES = new Set<WaveformStyle>(['crystal', 'nova']);

/** Named for where each visualizer is, not for the profile it stores: "look"
 *  and "stage" are this code's words, and 1.7.0's "Look being edited" picker
 *  read to people as a mystery. */
const STAGE_OPTIONS: { id: StageKey; label: string }[] = [
  { id: 'banner', label: 'Strip under EQ' },
  { id: 'immersive', label: 'Full screen' },
];

const percent = (v: number) => `${Math.round(v * 100)}%`;
const pixels = (v: number) => `${v.toFixed(0)} px`;
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// ── Page ──────────────────────────────────────────────────────────────────

interface Props {
  /** Which look the controls edit. Owned by the sheet so it can start at the
   *  look on screen each time the sheet opens. */
  stage: StageKey;
  onStage: (s: StageKey) => void;
  /** Either look, resolved. Reads and writes both name `stage`, never the
   *  active one: the page edits a look without switching modes. */
  resolveFor: (stage: StageKey) => ResolvedSettings;
  updateVisual: <K extends keyof VisualProfile>(
    key: K,
    value: VisualProfile[K],
    stage?: StageKey,
  ) => void;
  update: <K extends keyof SharedSettings>(key: K, value: SharedSettings[K]) => void;
  resetActiveProfile: (stage?: StageKey) => void;
  /** Shared settings (palette, custom colours, auto-tint) are the same for
   *  both looks, so they read from the sheet's own resolved settings. */
  shared: ResolvedSettings;
  /** The album-art palette when auto-tint is on, so the style previews wear
   *  the colours the visualizer is wearing. */
  paletteOverride: Palette | null;
  /** Whether the sheet is open; the previews draw only then. */
  open: boolean;
}

export function VisualsPage({
  stage,
  onStage,
  resolveFor,
  updateVisual,
  update,
  resetActiveProfile,
  shared,
  paletteOverride,
  open,
}: Props) {
  const s = resolveFor(stage);
  const style = s.waveformStyle;
  const styleLabel = STYLE_OPTIONS.find((o) => o.id === style)?.label ?? 'Bar shape';
  const otherName = stage === 'banner' ? 'full-screen' : 'strip';
  const set = <K extends keyof VisualProfile>(key: K, value: VisualProfile[K]) =>
    updateVisual(key, value, stage);

  return (
    <>
      <SettingGroup title="Which visualizer">
        <SettingRow
          id="visualStage"
          control={
            <Segmented<StageKey>
              label={settingById('visualStage').title}
              value={stage}
              options={STAGE_OPTIONS}
              onChange={onStage}
            />
          }
        />
      </SettingGroup>

      <SettingGroup title="Style">
        <SettingRow
          id="waveformStyle"
          control={
            <StyleTiles<WaveformStyle>
              value={style}
              options={STYLE_OPTIONS}
              onChange={(v) => set('waveformStyle', v)}
              renderPreview={(id) => (
                <StylePreview style={id} settings={s} palette={paletteOverride} active={open} />
              )}
            />
          }
        />
      </SettingGroup>

      {style === 'particles' && (
        <SettingGroup title={styleLabel}>
          <SettingSlider
            id="particleDensity"
            value={s.particleDensity}
            min={0.15}
            max={2}
            step={0.05}
            format={percent}
            onChange={(v) => set('particleDensity', v)}
          />
          <SettingSlider
            id="particleSize"
            value={s.particleSize}
            min={0.3}
            max={2.5}
            step={0.05}
            format={percent}
            onChange={(v) => set('particleSize', v)}
          />
        </SettingGroup>
      )}

      {RADIAL_STYLES.has(style) && (
        <SettingGroup title={styleLabel}>
          {/* One stored value, two meanings — see scopeDensity in settings.ts. */}
          <SettingSlider
            id={CURVE_STYLES.has(style) ? 'scopeResolution' : 'scopeDensity'}
            value={s.scopeDensity}
            min={0.05}
            max={1}
            step={0.01}
            format={percent}
            onChange={(v) => set('scopeDensity', v)}
          />
          {/* Full screen only, because the effect is: four corner glows have
              nowhere to go across a 110px strip, so the banner profile never
              draws them and a slider here would be inert. Keyed on the look
              being edited, not the one on screen. */}
          {stage === 'immersive' && (
            <SettingSlider
              id="scopeAmbience"
              value={s.scopeAmbience}
              min={0}
              max={2}
              step={0.05}
              format={(v) => (v === 0 ? 'off' : percent(v))}
              onChange={(v) => set('scopeAmbience', v)}
            />
          )}
        </SettingGroup>
      )}

      {BAR_STYLES.has(style) && (
        <SettingGroup title={styleLabel}>
          <SettingSlider
            id="barWidth"
            value={s.barWidth}
            min={1}
            max={12}
            step={1}
            format={pixels}
            onChange={(v) => set('barWidth', v)}
          />
          <SettingSlider
            id="barGap"
            value={s.barGap}
            min={0}
            max={6}
            step={1}
            format={pixels}
            onChange={(v) => set('barGap', v)}
          />
        </SettingGroup>
      )}

      <SettingGroup title="Motion">
        <SettingSlider id="glow" value={s.glow} min={0} max={1} step={0.01} onChange={(v) => set('glow', v)} />
        <SettingSlider
          id="trail"
          value={s.trail}
          min={0}
          max={0.6}
          step={0.01}
          onChange={(v) => set('trail', v)}
        />
        <SettingSlider
          id="sensitivity"
          // Off: the chip beside the title is a control with no row of its
          // own, so its explanation rides on this description. A tooltip
          // alone would leave it undescribed. Named in the sentence, because
          // the catalogue line starts at its verb: joined bare, "Evens
          // loudness out…" read as the multiplier doing it.
          {...(s.autoGain
            ? {
                title: 'Sensitivity (trim)',
                description:
                  'How strongly the visuals react. Auto level evens loudness out song to song first, and this trims on top.',
              }
            : {
                description: `${settingById('sensitivity').description} Auto level ${lowerFirst(settingById('autoGain').description)}`,
              })}
          value={s.sensitivity}
          min={0.5}
          max={10}
          step={0.05}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => set('sensitivity', v)}
          trailing={
            <button
              type="button"
              className="st-chip"
              data-setting-id="autoGain"
              aria-pressed={s.autoGain}
              title={settingById('autoGain').description}
              onClick={() => set('autoGain', !s.autoGain)}
            >
              <span className="st-chip-dot" aria-hidden="true" />
              Auto level
            </button>
          }
        />
        <SettingSlider
          id="smoothing"
          value={s.smoothing}
          min={0}
          max={0.95}
          step={0.01}
          onChange={(v) => set('smoothing', v)}
        />
        <SettingRow
          id="spectralPosition"
          control={
            <Switch
              label={settingById('spectralPosition').title}
              checked={s.spectralPosition}
              onChange={(v) => set('spectralPosition', v)}
            />
          }
        />
      </SettingGroup>

      <SettingGroup title="Colour">
        <SettingRow
          id="palette"
          control={
            <PaletteSwatches
              value={shared.palette}
              customColors={shared.customColors}
              onChange={(v) => update('palette', v)}
            />
          }
        />
        {shared.palette === 'custom' && (
          <SettingRow
            id="customColors"
            control={
              <div className="st-custom-colors">
                {(['Low', 'Mid', 'High'] as const).map((label, i) => (
                  <label className="st-custom-color" key={label}>
                    <input
                      type="color"
                      value={shared.customColors[i]}
                      onChange={(e) => {
                        const next = [...shared.customColors] as [string, string, string];
                        next[i] = e.target.value;
                        update('customColors', next);
                      }}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            }
          />
        )}
        <SettingRow
          id="autoTint"
          control={
            <Switch
              label={settingById('autoTint').title}
              checked={shared.autoTintFromAlbumArt}
              onChange={(v) => update('autoTintFromAlbumArt', v)}
            />
          }
        />
      </SettingGroup>

      {/* Last, after everything it resets, and named for the visualizer it
          acts on. Colour above is shared by both and is not reset. */}
      <SettingGroup title="Reset">
        <SettingRow
          id="resetLook"
          title={stage === 'banner' ? 'Reset the strip' : 'Reset full screen'}
          description={`Puts this visualizer's style and motion back to their defaults. The ${otherName} visualizer, the colours and every other setting stay.`}
          control={
            <SettingButton onClick={() => resetActiveProfile(stage)}>
              {stage === 'banner' ? 'Reset strip' : 'Reset full screen'}
            </SettingButton>
          }
        />
      </SettingGroup>
    </>
  );
}
