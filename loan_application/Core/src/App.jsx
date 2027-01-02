import { useEffect, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import AppRoutes from './routes/AppRoutes';
import { AuthProvider } from './context/AuthContext';
import { LoadingProvider } from './context/LoadingContext';
import ErrorBoundary from './components/ErrorBoundary/ErrorBoundary';
import './styles/StandardUI.css';
import { migrateLegacyOnboardingDrafts } from './storage/onboardingDraftStorage';

const draftMigrationPromise = migrateLegacyOnboardingDrafts({ timeoutMs: 2500 });

function DraftStorageBootstrap({ children }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    draftMigrationPromise
      .then((result) => {
        if (result?.failed && result.error) {
          console.error('[OnboardingDraftStorage] Draft recovery failed; original data was retained.', result.error);
        } else if (result?.skipped && result.reason) {
          console.warn(`[OnboardingDraftStorage] Draft migration skipped; original data was retained. ${result.reason}`);
        }
      })
      .catch((error) => {
        console.error('[OnboardingDraftStorage] Draft recovery failed; original data was retained.', error);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => { active = false; };
  }, []);

  if (!ready) return <div role="status" aria-live="polite">Loading…</div>;
  return children;
}

function App() {
  return (
    <DraftStorageBootstrap>
      <AuthProvider>
        <LoadingProvider>
          <BrowserRouter>
            <ErrorBoundary>
              <AppRoutes />
            </ErrorBoundary>
          </BrowserRouter>
        </LoadingProvider>
      </AuthProvider>
    </DraftStorageBootstrap>
  );
}

export default App;
