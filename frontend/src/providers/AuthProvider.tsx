'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, apiGet, apiRequest, type AuthResult, type RegisterInput, type User } from '@/lib/api';

const TOKEN_KEY = 'classconnect.token';

type AuthState =
  | { status: 'loading'; user: null; token: null }
  | { status: 'anonymous'; user: null; token: null }
  | { status: 'authenticated'; user: User; token: string };

interface AuthContextValue {
  state: AuthState;
  login(identifier: string, password: string): Promise<User>;
  register(input: RegisterInput): Promise<User>;
  updateUser(user: User): void;
  logout(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ANONYMOUS: AuthState = { status: 'anonymous', user: null, token: null };

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', user: null, token: null });

  // Restore a saved session: the token is only trusted once /me accepts it.
  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      const token = window.localStorage.getItem(TOKEN_KEY);
      if (!token) {
        if (!cancelled) setState(ANONYMOUS);
        return;
      }
      try {
        const { user } = await apiGet<{ user: User }>('/api/auth/me', token);
        if (!cancelled) setState({ status: 'authenticated', user, token });
      } catch (error) {
        // Expired or revoked token: forget it. A network failure keeps it for next time.
        if (error instanceof ApiError && error.status === 401) {
          window.localStorage.removeItem(TOKEN_KEY);
        }
        if (!cancelled) setState(ANONYMOUS);
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  const accept = useCallback(({ token, user }: AuthResult) => {
    window.localStorage.setItem(TOKEN_KEY, token);
    setState({ status: 'authenticated', user, token });
    return user;
  }, []);

  const login = useCallback(
    async (identifier: string, password: string) =>
      accept(await apiRequest<AuthResult>('/api/auth/login', { method: 'POST', body: { identifier, password } })),
    [accept],
  );

  const register = useCallback(
    async (input: RegisterInput) =>
      accept(await apiRequest<AuthResult>('/api/auth/register', { method: 'POST', body: input })),
    [accept],
  );

  const updateUser = useCallback((user: User) => {
    setState((curr) => (curr.status === 'authenticated' ? { ...curr, user } : curr));
  }, []);

  const logout = useCallback(() => {
    window.localStorage.removeItem(TOKEN_KEY);
    setState(ANONYMOUS);
  }, []);

  const value = useMemo(() => ({ state, login, register, updateUser, logout }), [state, login, register, updateUser, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
