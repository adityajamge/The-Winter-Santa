import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './configure-amplify';

const root = document.getElementById('root');

if (!root) {
  throw new Error('The React root element is missing.');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
