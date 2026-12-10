// Status: generated, not run
import '@atlaskit/css-reset';
import './index.css';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import { App } from './App';

const THEME_WAIT_MS = 1_500;

// No StrictMode: @atlaskit/portal 7.1 appends its container during render and removes it in an
// effect cleanup, so StrictMode's dev-only effect replay leaves every modal in a detached node.
function render() {
  createRoot(document.getElementById('root')!).render(<App />);
}

// Follow the Jira theme (light or dark). Render anyway if the host is slow to answer.
Promise.race([view.theme.enable(), new Promise((r) => setTimeout(r, THEME_WAIT_MS))])
  .catch(() => undefined)
  .finally(render);
