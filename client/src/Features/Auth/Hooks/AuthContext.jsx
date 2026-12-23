import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authService } from "../Services/auth.service";
import { clearSignupDrafts } from "../Services/signupSession";
import { clearAuthFlowDrafts } from "../Services/authFlowSession";

export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true); // true while we check the existing session
  const [sessionError, setSessionError] = useState("");
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const sessionRevision = useRef(0);
  const retrySession = useCallback(() => setRestoreAttempt((value) => value + 1), []);

  // restore the session on first load
  useEffect(() => {
    let active = true;
    let timer;
    const revision = sessionRevision.current;
    async function restore() {
      if (!active || revision !== sessionRevision.current) return;
      try {
        const data = await authService.me();
        if (!active || revision !== sessionRevision.current) return;
        if (!data?.user) throw new Error("Invalid session response.");
        setUser(data.user);
        setSessionError("");
      } catch (error) {
        if (!active || revision !== sessionRevision.current) return;
        if ([401, 403].includes(error.status)) {
          setUser(null);
          setSessionError("");
        } else {
          setSessionError("Could not check your session. Reconnecting to the server...");
          timer = window.setTimeout(restore, 3000);
        }
      } finally {
        if (active && revision === sessionRevision.current) setLoading(false);
      }
    }
    restore();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [restoreAttempt]);

  const acceptUser = useCallback((next) => {
    sessionRevision.current += 1;
    setUser(next);
    setSessionError("");
    setLoading(false);
    clearSignupDrafts();
  }, []);

  const login = useCallback(async (credentials) => {
    const data = await authService.login(credentials);
    if (data.requiresVerification) {
      acceptUser(null);
      return data;
    }
    acceptUser(data.user);
    return data;
  }, [acceptUser]);

  /** Second step after login() reported requiresVerification: enter the emailed code. */
  const verifyLogin = useCallback(async (payload) => {
    const data = await authService.verifyLogin(payload);
    acceptUser(data.user);
    return data.user;
  }, [acceptUser]);

  const register = useCallback(async (payload) => {
    const data = await authService.register(payload);
    acceptUser(data.user);
    return data; // includes verificationEmailSent, so the UI can report SMTP failures
  }, [acceptUser]);

  const clearSession = useCallback(() => {
    acceptUser(null);
    clearAuthFlowDrafts();
  }, [acceptUser]);

  const logout = useCallback(async () => {
    await authService.logout();
    clearSession();
  }, [clearSession]);

  // called after a profile update so the topbar / pages show fresh values
  const updateUser = useCallback((next) => setUser((u) => (u ? { ...u, ...next } : next)), []);

  const value = useMemo(
    () => ({ user, loading, sessionError, retrySession, isAuthenticated: Boolean(user), login, verifyLogin, register, logout, clearSession, updateUser }),
    [user, loading, sessionError, retrySession, login, verifyLogin, register, logout, clearSession, updateUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
