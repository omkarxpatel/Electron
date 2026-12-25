import React from 'react';
import ReactDOM from 'react-dom/client';
import { StageApp } from './StageApp';
import { ErrorBoundary } from '../components/ErrorBoundary';
import './stage.css';

// Same boundary as the main window and the notch: unwrapped, a throw anywhere
// in the scene unmounts the tree and leaves a black window with no way to say
// why.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <StageApp />
    </ErrorBoundary>
  </React.StrictMode>,
);
