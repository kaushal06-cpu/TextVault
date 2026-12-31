import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ChatImport } from './components/ChatImport.tsx';
import { CodeExport } from './components/CodeExport.tsx';
import './index.css';

// Remove any stale dev service worker left over from earlier VitePWA dev sessions
if (import.meta.env.DEV && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      if (registration.active?.scriptURL.includes('dev-sw') || registration.installing?.scriptURL.includes('dev-sw')) {
        void registration.unregister();
      }
    }
  }).catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <CodeExport />
    <ChatImport />
  </>,
);
