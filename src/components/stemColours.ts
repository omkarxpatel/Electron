import type { StemName } from '../audio/stemsTiming';

// Fixed, not the palette's: a part keeps its colour in the rows, the lanes and
// the spectrum, so it can be followed across all three.
export const PART_COLOURS: Record<StemName, string> = {
  vocals: '#f472b6',
  drums: '#fbbf24',
  bass: '#60a5fa',
  other: '#34d399',
};
