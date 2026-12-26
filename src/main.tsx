import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from './components/shared/AppErrorBoundary.tsx';
import { AuthGate } from './features/auth/AuthGate.tsx';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <AuthGate>
      <App />
    </AuthGate>
  </AppErrorBoundary>
);
