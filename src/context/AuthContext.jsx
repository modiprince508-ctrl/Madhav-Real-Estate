import { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest, refreshSession, setAccessToken } from '../lib/api';

const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const restoreSession = async () => {
      try {
        const refreshed = await refreshSession();
        if (!active) return;

        if (refreshed?.user) {
          setUser(refreshed.user);
          setIsAdmin(refreshed.user.role === 'ADMIN');
        } else {
          setUser(null);
          setIsAdmin(false);
        }
      } catch {
        if (!active) return;
        setUser(null);
        setIsAdmin(false);
      } finally {
        if (active) setLoading(false);
      }
    };

    restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const signIn = async (email, password) => {
    try {
      const data = await apiRequest(
        '/api/v1/auth/login',
        {
          method: 'POST',
          body: { email, password },
        },
        false
      );
      setAccessToken(data.accessToken);
      setUser(data.user);
      setIsAdmin(data.user?.role === 'ADMIN');
      return { data, error: null };
    } catch (err) {
      return { data: null, error: { message: err.message || 'Sign in failed' } };
    }
  };

  const signOut = async () => {
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' }, false);
    } catch {
      // Clear local session state even if network request fails
    } finally {
      setAccessToken(null);
      setUser(null);
      setIsAdmin(false);
    }
    return { error: null };
  };

  const value = {
    signIn,
    signOut,
    user,
    isAdmin,
    loading,
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  return useContext(AuthContext);
};
