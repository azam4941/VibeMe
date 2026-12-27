import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import socketService from '../services/socket';
import { isPlayApp } from '../utils/subscription';

const AuthContext = createContext(null);

/** In the free Play app, tell the server before any screen loads, so nothing comes back locked. */
async function withPlayAccess(user) {
  if (!isPlayApp() || !user || user.freeAccess) return user;
  try {
    return await api.claimPlayAccess();
  } catch (e) {
    console.warn('Could not switch on free access:', e?.message || e);
    return user;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(api.getUser());
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(!!api.getToken());

  useEffect(() => {
    const initAuth = async () => {
      const token = api.getToken();
      const savedUser = api.getUser();

      if (!(token && savedUser)) {
        setIsAuthenticated(false);
        setLoading(false);
        // Signed out: wake a sleeping server now, while the sign-in screen is showing.
        api.warmUp();
        return;
      }

      // Signed in before: open the app straight away with the saved profile instead of making the person stare at the
      // splash while the server answers (a sleeping server can take up to a minute). The profile is refreshed below.
      setIsAuthenticated(true);
      setLoading(false);
      socketService.connect();
      // register is auto-handled by socket on connect

      try {
        const updated = await withPlayAccess(await api.getProfile());
        setUser(updated);
        api.setUser(updated);
      } catch (e) {
        console.error('Auth check failed:', e);
        // Sign out only when the server says this session is no longer valid (401) or the account is gone (404).
        // A slow or unreachable server must not log anyone out.
        if (e?.status === 401 || e?.status === 404) logout();
      }
    };

    initAuth();
  }, []);

  const login = async (phoneNumber, otp) => {
    const result = await api.verifyOtp(phoneNumber, otp);
    api.setToken(result.token);
    const signedIn = await withPlayAccess(result.user);
    api.setUser(signedIn);
    setUser(signedIn);
    setIsAuthenticated(true);
    
    socketService.connect();
    // register is auto-handled by socket on connect
    
    return result;
  };

  const loginWithEmail = async (email, otp) => {
    const result = await api.verifyEmailOtp(email, otp);
    api.setToken(result.token);
    const signedIn = await withPlayAccess(result.user);
    api.setUser(signedIn);
    setUser(signedIn);
    setIsAuthenticated(true);

    socketService.connect();

    return result;
  };

  const loginWithFirebase = async (idToken) => {
    const result = await api.verifyFirebaseOtp(idToken);
    api.setToken(result.token);
    const signedIn = await withPlayAccess(result.user);
    api.setUser(signedIn);
    setUser(signedIn);
    setIsAuthenticated(true);
    
    socketService.connect();
    // register is auto-handled by socket on connect
    
    return result;
  };

  const loginWithGoogle = async (idToken) => {
    const result = await api.verifyGoogle(idToken);
    api.setToken(result.token);
    const signedIn = await withPlayAccess(result.user);
    api.setUser(signedIn);
    setUser(signedIn);
    setIsAuthenticated(true);

    socketService.connect();
    // register is auto-handled by socket on connect

    return result;
  };

  const logout = useCallback(() => {
    api.clearToken();
    setUser(null);
    setIsAuthenticated(false);
    socketService.disconnect();
  }, []);

  const refreshUser = async () => {
    try {
      const updated = await api.getProfile();
      setUser(updated);
      api.setUser(updated);
      return updated;
    } catch (e) {
      if (e.message?.includes('401') || e.message?.includes('Unauthorized')) {
        logout();
      }
    }
  };

  const updateLocalUser = (updatedData) => {
    const newUser = { ...user, ...updatedData };
    setUser(newUser);
    api.setUser(newUser);
  };

  return (
    <AuthContext.Provider value={{
      user, setUser, loading, isAuthenticated,
      login, loginWithEmail, loginWithFirebase, loginWithGoogle, logout, refreshUser, updateLocalUser
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}

export default AuthContext;
