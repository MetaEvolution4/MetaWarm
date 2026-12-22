import React, { useEffect, useState } from 'react';
import { AuthSession, getSession, setSession } from './lib/api';
import { LoginPage } from './pages/LoginPage';
import { ClientDashboard } from './pages/ClientDashboard';
import { AdminDashboard } from './pages/AdminDashboard';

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
      <LoginPage
        onSuccess={(s) => {
          setSessionState(s);
          if (s.user.roleCode === 'SUPER_ADMIN' || s.user.roleCode === 'ADMIN') {
            setViewAdmin(true);
          }
        }}
      />
    );
  }

  const isAdmin = session.user.roleCode === 'SUPER_ADMIN' || session.user.roleCode === 'ADMIN';
  if (isAdmin && (viewAdmin || !session.user.tenantId)) {
    return (
      <AdminDashboard
        onLogout={handleLogout}
        onSwitchToClient={session.user.tenantId ? () => setViewAdmin(false) : undefined}
      />
    );
  }

  return (
    <ClientDashboard
      session={session}
      onLogout={handleLogout}
      onOpenAdmin={isAdmin ? () => setViewAdmin(true) : undefined}
    />
  );
};

export default App;
