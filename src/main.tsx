import React from 'react';
import ReactDOM from 'react-dom/client';
import { createElectronPlatformAdapter } from './platform/electron/electronPlatformAdapter';
import { App } from './ui/App';
import { AppStateProvider } from './ui/context/AppStateContext';
import { PlatformProvider } from './ui/context/PlatformContext';
import './ui/styles/theme.css';
import './ui/styles/app.css';

const platformAdapter = createElectronPlatformAdapter();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PlatformProvider adapter={platformAdapter}>
      <AppStateProvider>
        <App />
      </AppStateProvider>
    </PlatformProvider>
  </React.StrictMode>,
);
