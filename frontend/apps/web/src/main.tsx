import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The one stylesheet: Tailwind, the theme tokens, the grid's CSS (exactly once, G-13).
// oxlint-disable-next-line import/no-unassigned-import
import '@/styles/index.css';
import { App } from '@/App';

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
