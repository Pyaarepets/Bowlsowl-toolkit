import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import { watchHostOverlays } from './lib/hostOverlay';

watchHostOverlays();

// Ask the browser to keep our IndexedDB data even under storage pressure.
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
