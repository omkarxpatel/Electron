import { useCallback, useState } from 'react';
import { BUILT_IN } from './model';
import { StageView } from './StageView';
import type { Stage, Toggles } from './types';

// Until the saved-stage store exists the window shows the built-in festival
// stage, held in local state; the Haze slider edits that stage's own haze.
// Full-speed strobes lives here and nowhere else: it is never persisted, so a
// reload is always back inside the 3-flashes-a-second cap (spec D8).
const INITIAL_TOGGLES: Toggles = { freeze: false, blinder: false, blackout: false, safety: false, fullStrobe: false };

export function StageApp() {
  const [stage, setStage] = useState<Stage>(() => BUILT_IN.find((s) => s.id === 'festival') ?? BUILT_IN[0]);
  const [toggles, setToggles] = useState<Toggles>(INITIAL_TOGGLES);
  const onToggles = useCallback((patch: Partial<Toggles>) => setToggles((t) => ({ ...t, ...patch })), []);
  const onHaze = useCallback((haze: number) => setStage((s) => ({ ...s, haze })), []);
  return <StageView stage={stage} toggles={toggles} onToggles={onToggles} onHaze={onHaze} />;
}
