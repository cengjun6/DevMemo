import React from 'react';
import ReactDOM from 'react-dom/client';
import { createTauriPlatformAdapter } from './platform/tauri/tauriAdapter';
import { App } from './ui/App';
import { AppStateProvider } from './ui/context/AppStateContext';
import { PlatformProvider } from './ui/context/PlatformContext';
import './ui/styles/theme.css';
import './ui/styles/app.css';

const platformAdapter = createTauriPlatformAdapter();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PlatformProvider adapter={platformAdapter}>
      <AppStateProvider>
        <App />
      </AppStateProvider>
    </PlatformProvider>
  </React.StrictMode>,
);
