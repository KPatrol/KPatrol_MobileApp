'use client';

import { useState, useCallback, useEffect } from 'react';
import { API_URL } from '@/lib/api';

interface User {
  id: string;
  email: string;
  name: string;
  avatar?: string;
  role: 'admin' | 'operator' | 'viewer';
  createdAt: string;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

interface LoginCredentials {
  email: string;
  password: string;
  rememberMe?: boolean;
}

interface RegisterData {
  name: string;
  email: string;
  password: string;
}

interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

const AUTH_COOKIE = 'kpatrol_access_token';

function setAuthCookie(token: string, days = 7) {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + days * 86_400_000).toUTCString();
  document.cookie = `${AUTH_COOKIE}=${token}; expires=${expires}; path=/; SameSite=Lax`;
}

function clearAuthCookie() {
  if (typeof document === 'undefined') return;
  document.cookie = `${AUTH_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    user: null,
    token: null,
    isAuthenticated: false,
    isLoading: true,
  });

  // Initialize auth state from storage
  useEffect(() => {
    const initAuth = async () => {
      try {
        const token = localStorage.getItem('accessToken');
        const userStr = localStorage.getItem('user');

        if (token && userStr) {
          const user = JSON.parse(userStr) as User;
          
          // Verify token is still valid
          const response = await fetch(`${API_URL}/auth/verify`, {
            headers: {
              'Authorization': `Bearer ${token}`,
            },
          });

          if (response.ok) {
            setAuthCookie(token);
            setState({
              user,
              token,
              isAuthenticated: true,
              isLoading: false,
            });
            return;
          }

          // Token invalid, try refresh — check session storage too,
          // because login() puts refreshToken in sessionStorage when
          // rememberMe is false. Without this, non-remembered users get
          // silently logged out as soon as the access token expires.
          const refreshToken =
            localStorage.getItem('refreshToken') ?? sessionStorage.getItem('refreshToken');
          if (refreshToken) {
            await refreshAccessToken(refreshToken);
            return;
          }
        }
      } catch (error) {
        console.error('[Auth] Init failed:', error);
        // Transient network failure — keep tokens, just mark not loading.
        // Next protected fetch will re-trigger auth or refresh.
        setState((prev) => ({ ...prev, isLoading: false }));
        return;
      }

      // No valid auth found
      setState({
        user: null,
        token: null,
        isAuthenticated: false,
        isLoading: false,
      });
    };

    initAuth();
  }, []);

  // Listen for 401/403 dispatched by apiFetch — try refresh, fall back to logout.
  // Without this, the only signal of a dead access token was a wall of 401s in
  // DevTools while the UI showed "no robots" forever.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let inFlight = false;
    const handler = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const refreshToken =
          localStorage.getItem('refreshToken') ?? sessionStorage.getItem('refreshToken');
        if (refreshToken) {
          const ok = await refreshAccessToken(refreshToken);
          if (!ok) await logout();
        } else {
          await logout();
        }
      } finally {
        inFlight = false;
      }
    };
    window.addEventListener('kpatrol:unauthorized', handler);
    return () => window.removeEventListener('kpatrol:unauthorized', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refresh access token
  const refreshAccessToken = async (refreshToken: string): Promise<boolean> => {
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
      });

      if (response.ok) {
        const data: AuthResponse = await response.json();

        // Keep refreshToken in whichever storage already held it so the
        // user's rememberMe choice survives refreshes.
        const inLocal = localStorage.getItem('refreshToken') !== null;
        localStorage.setItem('accessToken', data.accessToken);
        if (inLocal) {
          localStorage.setItem('refreshToken', data.refreshToken);
        } else {
          sessionStorage.setItem('refreshToken', data.refreshToken);
        }
        localStorage.setItem('user', JSON.stringify(data.user));
        setAuthCookie(data.accessToken);

        setState({
          user: data.user,
          token: data.accessToken,
          isAuthenticated: true,
          isLoading: false,
        });

        return true;
      }

      // Only logout on a definite auth rejection. Server errors (5xx) are
      // likely transient — keep credentials so the next interaction retries.
      if (response.status === 401 || response.status === 403) {
        logout();
        return false;
      }

      setState((prev) => ({ ...prev, isLoading: false }));
      return false;
    } catch (error) {
      // Network failure — do not nuke the session; let the next call retry.
      console.error('[Auth] Refresh failed:', error);
      setState((prev) => ({ ...prev, isLoading: false }));
      return false;
    }
  };

  // Login
  const login = useCallback(async (credentials: LoginCredentials): Promise<{ success: boolean; error?: string }> => {
    setState((prev) => ({ ...prev, isLoading: true }));

    try {
      const response = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(credentials),
      });

      const data = await response.json();

      if (response.ok) {
        const authData = data as AuthResponse;

        // Store tokens
        localStorage.setItem('accessToken', authData.accessToken);
        localStorage.setItem('user', JSON.stringify(authData.user));
        setAuthCookie(authData.accessToken, credentials.rememberMe ? 30 : 1);
        
        if (credentials.rememberMe) {
          localStorage.setItem('refreshToken', authData.refreshToken);
        } else {
          sessionStorage.setItem('refreshToken', authData.refreshToken);
        }

        setState({
          user: authData.user,
          token: authData.accessToken,
          isAuthenticated: true,
          isLoading: false,
        });

        return { success: true };
      }

      setState((prev) => ({ ...prev, isLoading: false }));
      return { success: false, error: data.message || 'Đăng nhập thất bại' };
    } catch (error) {
      setState((prev) => ({ ...prev, isLoading: false }));
      return { success: false, error: 'Không thể kết nối tới server' };
    }
  }, []);

  // Register
  const register = useCallback(async (data: RegisterData): Promise<{ success: boolean; error?: string }> => {
    setState((prev) => ({ ...prev, isLoading: true }));

    try {
      const response = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      });

      const result = await response.json();

      if (response.ok) {
        const authData = result as AuthResponse;

        localStorage.setItem('accessToken', authData.accessToken);
        localStorage.setItem('refreshToken', authData.refreshToken);
        localStorage.setItem('user', JSON.stringify(authData.user));
        setAuthCookie(authData.accessToken);

        setState({
          user: authData.user,
          token: authData.accessToken,
          isAuthenticated: true,
          isLoading: false,
        });

        return { success: true };
      }

      setState((prev) => ({ ...prev, isLoading: false }));
      return { success: false, error: result.message || 'Đăng ký thất bại' };
    } catch (error) {
      setState((prev) => ({ ...prev, isLoading: false }));
      return { success: false, error: 'Không thể kết nối tới server' };
    }
  }, []);

  // Logout
  const logout = useCallback(async () => {
    try {
      const token = localStorage.getItem('accessToken');
      if (token) {
        await fetch(`${API_URL}/auth/logout`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
          },
        });
      }
    } catch (error) {
      console.error('[Auth] Logout error:', error);
    }

    // Clear storage — including Zustand persist + any UI prefs
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user');
    localStorage.removeItem('selectedRobotId');
    // Wipe every kpatrol-* persist key so settings reset to defaults on next login
    if (typeof window !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('kpatrol-')) keysToRemove.push(k);
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    }
    sessionStorage.removeItem('refreshToken');
    clearAuthCookie();

    setState({
      user: null,
      token: null,
      isAuthenticated: false,
      isLoading: false,
    });

    // Hard redirect so all providers (RobotProvider, etc.) reset cleanly
    if (typeof window !== 'undefined') {
      window.location.href = '/login';
    }
  }, []);

  // Update profile
  const updateProfile = useCallback(async (updates: Partial<User>): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch(`${API_URL}/auth/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${state.token}`,
        },
        body: JSON.stringify(updates),
      });

      const data = await response.json();

      if (response.ok) {
        const updatedUser = { ...state.user, ...data } as User;
        localStorage.setItem('user', JSON.stringify(updatedUser));
        
        setState((prev) => ({
          ...prev,
          user: updatedUser,
        }));

        return { success: true };
      }

      return { success: false, error: data.message || 'Cập nhật thất bại' };
    } catch (error) {
      return { success: false, error: 'Không thể kết nối tới server' };
    }
  }, [state.token, state.user]);

  // Change password
  const changePassword = useCallback(async (currentPassword: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch(`${API_URL}/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${state.token}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = await response.json();

      if (response.ok) {
        return { success: true };
      }

      return { success: false, error: data.message || 'Đổi mật khẩu thất bại' };
    } catch (error) {
      return { success: false, error: 'Không thể kết nối tới server' };
    }
  }, [state.token]);

  // Forgot password
  const forgotPassword = useCallback(async (email: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch(`${API_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();

      if (response.ok) {
        return { success: true };
      }

      return { success: false, error: data.message || 'Không thể gửi email' };
    } catch (error) {
      return { success: false, error: 'Không thể kết nối tới server' };
    }
  }, []);

  return {
    // State
    user: state.user,
    token: state.token,
    isAuthenticated: state.isAuthenticated,
    isLoading: state.isLoading,

    // Actions
    login,
    register,
    logout,
    updateProfile,
    changePassword,
    forgotPassword,
  };
}
