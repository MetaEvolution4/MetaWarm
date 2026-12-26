import React, { Suspense, useEffect, useState } from 'react';
import { AuthSession, getSession, setSession } from './lib/api';
import { LoginPage } from './pages/LoginPage';
import { ClientDashboard } from './pages/ClientDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';

const AdminDashboard = React.lazy(() =>
  import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
);

export const App: React.FC = () => {
  const [session, setSessionState] = useState<AuthSession | null>(() => getSession());
  const [viewAdmin, setViewAdmin] = useState(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem('metawarm_theme') || 'light';
    document.documentElement.classList.toggle('dark', savedTheme === 'dark');
  }, []);

  const handleLogout = () => {
    setSession(null);
    setSessionState(null);
    setViewAdmin(false);
  };

  if (!session) {
    return (
      <ErrorBoundary>
        <LoginPage
          onSuccess={(s) => {
            setSessionState(s);
            if (s.user.roleCode === 'SUPER_ADMIN' || s.user.roleCode === 'ADMIN') {
              setViewAdmin(true);
            }
          }}
        />
      </ErrorBoundary>
    );
  }

  const isAdmin = session.user.roleCode === 'SUPER_ADMIN' || session.user.roleCode === 'ADMIN';
  if (isAdmin && (viewAdmin || !session.user.tenantId)) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
              Carregando Painel Administrativo...
            </div>
          }
        >
          <AdminDashboard
            onLogout={handleLogout}
            onSwitchToClient={session.user.tenantId ? () => setViewAdmin(false) : undefined}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <ClientDashboard
        session={session}
        onLogout={handleLogout}
        onOpenAdmin={isAdmin ? () => setViewAdmin(true) : undefined}
      />
    </ErrorBoundary>
  );
};

export default App;
