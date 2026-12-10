// Status: generated, not run
import '@atlaskit/css-reset';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import { App } from './App';

const THEME_WAIT_MS = 1_500;

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

// Follow the Jira theme (light or dark). Render anyway if the host is slow to answer.
Promise.race([view.theme.enable(), new Promise((r) => setTimeout(r, THEME_WAIT_MS))])
  .catch(() => undefined)
  .finally(render);
