import { createContext, useContext, useEffect, useState } from 'react';
import {
  fetchCurrentAdmin,
  loginAdmin,
  logoutAdmin,
} from '../api/adminApi.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchCurrentAdmin()
      .then((user) => setAdmin(user))
      .catch(() => setAdmin(null))
      .finally(() => setLoading(false));
  }, []);

  async function login(email, password) {
    const data = await loginAdmin(email, password);
    setAdmin(data.user);
    return data.user;
  }

  async function logout() {
    await logoutAdmin();
    setAdmin(null);
  }

  return (
    <AuthContext.Provider value={{ admin, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
