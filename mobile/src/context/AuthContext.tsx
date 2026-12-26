import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  apiRequest,
  clearTokens,
  getAccessToken,
  getApiBaseUrl,
  loadSavedApiUrl,
  saveApiUrl,
  storeTokens,
} from '../api/client';

export interface UserSummary {
  id: string;
  college_id: string | null;
  college_name: string | null;
  college_domain: string | null;
  college_timezone: string;
  email: string;
  role: 'student' | 'faculty_management' | 'founder';
  name: string;
  avatar_url?: string | null;
  is_disabled: boolean;
  verification_status: 'unverified' | 'pending_review' | 'verified' | 'rejected' | 'retake_required';
  verification_note?: string | null;
  student_profile?: any;
  faculty_profile?: any;
}

interface AuthContextValue {
  user: UserSummary | null;
  loading: boolean;
  apiBaseUrl: string;
  updateApiBaseUrl: (url: string) => Promise<void>;
  login: (email: string, password: string) => Promise<UserSummary>;
  completeSession: (accessToken: string, refreshToken: string, user: UserSummary) => Promise<void>;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  apiBaseUrl: 'http://localhost:8000',
  updateApiBaseUrl: async () => {},
  login: async () => {
    throw new Error('AuthProvider missing');
  },
  completeSession: async () => {},
  refreshUser: async () => {},
  logout: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiBaseUrl, setApiBaseUrl] = useState(getApiBaseUrl());

  const refreshUser = useCallback(async () => {
    try {
      const token = await getAccessToken();
      if (!token) {
        setUser(null);
        return;
      }
      const me = await apiRequest<UserSummary>('/api/auth/me');
      setUser(me);
    } catch {
      await clearTokens();
      setUser(null);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const url = await loadSavedApiUrl();
      setApiBaseUrl(url);
      await refreshUser();
      setLoading(false);
    })();
  }, [refreshUser]);

  const updateApiBaseUrl = async (url: string) => {
    const saved = await saveApiUrl(url);
    setApiBaseUrl(saved);
  };

  const completeSession = async (accessToken: string, refreshToken: string, u: UserSummary) => {
    await storeTokens(accessToken, refreshToken);
    setUser(u);
  };

  const login = async (email: string, password: string): Promise<UserSummary> => {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: { email, password, device_info: 'CampusLine Expo Client' },
    });
    await storeTokens(res.access_token, res.refresh_token);
    setUser(res.user);
    return res.user;
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {}
    await clearTokens();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, apiBaseUrl, updateApiBaseUrl, login, completeSession, refreshUser, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
