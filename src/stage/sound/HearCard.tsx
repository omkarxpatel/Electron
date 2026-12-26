import { Fragment } from 'react';
import { BANDS, type Band, type Hearing } from '../acoustics';

// ── Constants ─────────
const BAND_NAMES: Record<Band, string> = { sub: 'Sub', low: 'Low', mid: 'Mid', high: 'High' };
/** How far off centre the image is, as a share of the way to one side: under the first it reads as the centre, under the second as slightly to one side. */
const CENTRE_IMAGE = 0.15;
const SLIGHT_IMAGE = 0.4;
const MAX_ARRIVALS = 6;

function imageWord(image: number): string {
  const a = Math.abs(image), side = image < 0 ? 'left' : 'right';
  return a < CENTRE_IMAGE ? 'centre' : a < SLIGHT_IMAGE ? 'slightly ' + side : side;
}

/**
 * The band an arrival is loudest in. A sub row reaches the front of a field
 * before the hang does, and listed bare it read as the first thing you hear;
 * "Sub" beside it says why the card names the hang instead.
 */
const loudest = (db: Record<Band, number>): Band => BANDS.reduce((b, k) => (db[k] > db[b] ? k : b));

/** "What you hear here": the acoustic model's estimate for the listener's spot. */
export function HearCard({ hearing }: { hearing: Hearing }) {
  // firstId, not arrivals[0]: the earliest arrival can be a sub row's faint mid, which nobody hears first.
  const first = hearing.arrivals.find((a) => a.itemId === hearing.firstId) ?? null;
  return (
    <section className="hear" id="hear" aria-labelledby="hear-h">
      <h3 className="sub" id="hear-h">What you hear here</h3>
      {hearing.arrivals.length === 0 ? (
        <p>No speakers on this stage yet. Add some under Sound in the Build tab.</p>
      ) : (
        <>
          {/* Each band kept whole: in a 360 px panel the line broke as "High" and "96 dB" on two rows. */}
          <p id="hear-levels">
            {BANDS.map((b, i) => (
              <Fragment key={b}>{i > 0 && ' · '}<span>{`${BAND_NAMES[b]} ${Math.round(hearing.db[b])} dB`}</span></Fragment>
            ))} (estimate)
          </p>
          {/* "First you hear", not "first to arrive": it is the first within 15 dB of
              the loudest (firstId), so it can sit below an earlier, fainter arrival in the list. */}
          {first && <p id="hear-first">First you hear: {first.name}, {Math.round(first.ms)} ms</p>}
          <ol className="arrivals" aria-label="Arrivals, earliest first">
            {hearing.arrivals.slice(0, MAX_ARRIVALS).map((a) => {
              const b = loudest(a.db);
              return (
                <li key={a.itemId}>
                  <span>{a.name}</span>
                  <span>{Math.round(a.ms)} ms</span>
                  <span>{BAND_NAMES[b]} {Math.round(a.db[b])} dB</span>
                </li>
              );
            })}
          </ol>
          <p id="hear-image">Image: {imageWord(hearing.image)}</p>
          <p id="hear-clarity">Clarity {Math.round(hearing.clarity)} of 100</p>
          {hearing.notes.length > 0 ? (
            // Two towers with one name give two identical notes, so the index is the key.
            <ul className="notes" id="hear-notes">{hearing.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          ) : (
            <p id="hear-notes">Nothing to fix here.</p>
          )}
        </>
      )}
      <p className="hint">Estimated from where the speakers are, how they point and how loud they are. It doesn't change what you hear from the app.</p>
    </section>
  );
}
