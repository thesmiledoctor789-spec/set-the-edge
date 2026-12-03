import { createRoot } from 'react-dom/client';

import { ErrorBoundary } from '@/components/error-boundary';

import './index.css';
// This small, selector-scoped stylesheet must be part of the HTML entry CSS.
// Rollup merges conditional dynamic imports before Vite's CSS preload transform,
// dropping admin-only CSS dependencies even when separate loader functions are
// used. Styles contain no private data or API code; public routes stay read-only.
import './admin/admin.css';

const root = createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
});

// Choose the entry before rendering, not inside a lazy Suspense boundary.
// Admin reloads should neither fetch public pages nor wait for React's lazy
// fallback reveal delay. The public entry never imports private admin code.
const admin = /^\/admin(?:-next)?(?:\/|$)/.test(window.location.pathname);
const entry = admin ? import('./admin/AdminApp') : import('./App');
entry.then(({ default: App }) => {
  const base = window.location.pathname.startsWith('/admin-next') ? '/admin-next' : '/admin';
  root.render(<ErrorBoundary><App {...(admin ? { base } : {})} /></ErrorBoundary>);
}).catch((error: unknown) => {
  console.error('Application entry failed', error);
  root.render(<div role="alert">Sunday Ledger could not load. Reload to try again.</div>);
});
