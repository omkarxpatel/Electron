import React from 'react';
import ReactDOM from 'react-dom/client';
import { StageApp } from './StageApp';
import { ErrorBoundary, type BoundaryReset } from '../components/ErrorBoundary';
import { STORAGE_KEY } from './store';
import './stage.css';

// The Stage shares the main window's origin, so the default reset would clear
// the MAIN window's appearance and leave the one stored value this window
// reads back at launch. Its own reset clears only that.
const STAGE_RESET: BoundaryReset = {
  keys: [STORAGE_KEY],
  label: 'Reset stages & reload',
  note: "Reset clears the stages you built and the saved view, and opens the built-in Festival stage. A copy of your stages is kept. The main window's settings, your pads and your takes are left alone.",
  // Stages are hours of someone's building; the copy lets them be recovered by hand.
  backup: true,
};

// Same boundary as the main window and the notch: unwrapped, a throw anywhere
// in the scene unmounts the tree and leaves a black window with no way to say
// why.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary reset={STAGE_RESET}>
      <StageApp />
    </ErrorBoundary>
  </React.StrictMode>,
);
