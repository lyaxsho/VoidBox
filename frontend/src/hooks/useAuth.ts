import { useState, useEffect, useCallback } from 'react';
import { onLeaveAccount, sameAccount, savedUser, setAccount } from '../lib/account';

const BASE_URL = (import.meta.env.VITE_BACKEND_URL || 'http://localhost:4000/api').replace(/\/api$/, '');
const TOKEN_KEY = 'voidbox_token';
const USER_KEY = 'voidbox_user';

export interface User {
  id: string;
  email?: string;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  email_verified?: boolean;
  secure_upload_enabled: boolean;
  is_admin?: boolean;
  telegram_linked: boolean;
  telegram_id?: number;
  channel_id?: number;
  channel_ids?: number[];
  folders?: string[];
  created_at: string;
  /** Read-only token for download URLs (12 h). */
  download_token?: string;
  /** The same for thumbnail addresses, and only those. */
  thumb_token?: string;
}

export type LinkQrState =
  | { state: 'waiting'; url: string }
  | { state: 'linking' | 'linked' | 'expired' | 'offline' }
  | { state: 'password'; tempToken: string }
  | { state: 'failed'; error: string };

function authHeaders(): HeadersInit {
  const token = localStorage.getItem(TOKEN_KEY);
  return token
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    : { 'Content-Type': 'application/json' };
}

/** Save a session. Whatever another account left in this browser goes first. */
export function saveSession(token: string | undefined, u: User) {
  setAccount(u.id);
  if (token) localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(u));
}
/** Forget the session in this browser. */
export function dropSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  setAccount(null);
}
/** An answer about an account counts only while that account is still the one signed in. */
export const stillFor = (same: () => boolean, u?: User | null): u is User => !!u && same() && !!localStorage.getItem(TOKEN_KEY) && (savedUser()?.id ?? u.id) === u.id;

/** End the login on the server too. Leaves with the page if it must, and tries again after a lost connection. */
export async function endOnServer(token: string, waits = [2000, 10_000, 60_000]): Promise<void> {
  for (const wait of [...waits, 0]) {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/sign-out`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true });
      if (res.status < 500 && res.status !== 429) return;
    } catch { /* offline */ }
    if (wait) await new Promise((r) => setTimeout(r, wait));
  }
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(() => {
    // A corrupted saved user (e.g. the string "undefined") used to crash the whole app on start.
    const saved = savedUser() as User | null;
    if (!saved) localStorage.removeItem(USER_KEY);
    return saved;
  });
  // With a saved user the app renders at once and /me revalidates in the background. Waiting on
  // the API round trip before the first paint left phones on a blank screen on slow mobile data.
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem(TOKEN_KEY)) && !user);

  const persistSession = useCallback((token: string | undefined, u: User) => { saveSession(token, u); setUser(u); }, []);
  /** The same for an answer to a request made while signed in: a late one changes nothing. */
  const renewSession = useCallback((same: () => boolean, data: { token?: string; user?: User }) => {
    if (stillFor(same, data.user)) persistSession(data.token, data.user);
  }, [persistSession]);

  // Left somewhere else: by the change-password page, or in another tab.
  useEffect(() => onLeaveAccount(() => setUser(null)), []);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== TOKEN_KEY && e.key !== USER_KEY && e.key !== null) return;
      const saved = localStorage.getItem(TOKEN_KEY) ? savedUser() as User | null : null;
      // Signing in writes the token, then the user: wait for both.
      if (e.key === TOKEN_KEY && e.newValue) return;
      setAccount(saved?.id ?? null);
      setUser(saved);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setLoading(false);
      return;
    }

    const same = sameAccount();
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 8000);
    fetch(`${BASE_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal })
      .then(async (res) => {
        if (res.status === 401 || res.status === 403) {
          // The session really is gone: sign out. Unless somebody signed in since.
          if (localStorage.getItem(TOKEN_KEY) === token) { dropSession(); setUser(null); }
          return;
        }
        if (!res.ok) return; // server hiccup: keep the saved session
        // With a token when it upgrades one from an earlier version.
        renewSession(same, await res.json());
      })
      // Offline, timeout or flaky mobile data: keep the saved session instead of signing out.
      .catch(() => {})
      .finally(() => { window.clearTimeout(timer); setLoading(false); });
    return () => { window.clearTimeout(timer); };
  }, [renewSession]);

  // The download token in <img>/<video>/PDF URLs lives 12 h. Phones keep tabs alive for days, so
  // previews and thumbnails silently 401 after that. Fetch a fresh one when it is close to expiry.
  const downloadToken = user?.download_token;
  useEffect(() => {
    if (!downloadToken) return;
    let expiresAt = 0;
    try { expiresAt = JSON.parse(atob(downloadToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch { return; }
    const refresh = () => {
      const token = localStorage.getItem(TOKEN_KEY);
      if (!token || document.visibilityState === 'hidden' || expiresAt - Date.now() > 30 * 60 * 1000) return;
      const same = sameAccount();
      fetch(`${BASE_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => { if (data) renewSession(same, data); })
        .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [downloadToken, renewSession]);

  const signUp = useCallback(
    async (email: string, password: string, firstName?: string, lastName?: string) => {
      try {
        const res = await fetch(`${BASE_URL}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, firstName, lastName }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { error: { message: data.error || 'Signup failed' } };
        }
        if (data.token && data.user) {
          persistSession(data.token, data.user);
        }
        return { error: null, data };
      } catch {
        return { error: { message: 'Network error' } };
      }
    },
    [persistSession]
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      try {
        const res = await fetch(`${BASE_URL}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { error: { message: data.error || 'Login failed' } };
        }
        persistSession(data.token, data.user);
        return { error: null };
      } catch {
        return { error: { message: 'Network error' } };
      }
    },
    [persistSession]
  );

  const setSecureUpload = useCallback(
    async (enabled: boolean) => {
      const same = sameAccount();
      try {
        const res = await fetch(`${BASE_URL}/api/auth/secure-upload`, {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ enabled }),
        });
        const data = await res.json();
        if (!res.ok) {
          return {
            error: { message: data.error || 'Failed to update setting', code: data.code },
          };
        }
        renewSession(same, data);
        return { error: null, user: data.user as User };
      } catch {
        return { error: { message: 'Network error' } };
      }
    },
    [renewSession]
  );

  const checkEmail = useCallback(async (email: string): Promise<{ exists: boolean } | { error: string }> => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/check-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error || 'Failed to check email' };
      return { exists: data.exists as boolean };
    } catch {
      return { error: 'Network error' };
    }
  }, []);

  const resendVerification = useCallback(async (email: string): Promise<{ message?: string; error?: string }> => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/resend-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error || 'Failed to resend' };
      return { message: data.message };
    } catch {
      return { error: 'Network error' };
    }
  }, []);

  const requestMagicLink = useCallback(async (email: string): Promise<{ message?: string; error?: string }> => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/magic-link/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error || 'Failed to send sign-in code' };
      return { message: data.message };
    } catch {
      return { error: 'Network error' };
    }
  }, []);

  /** Exchange a 6-digit emailed code (verification or sign-in) for a session. */
  const verifyEmailCode = useCallback(async (email: string, code: string): Promise<{ error: { message: string } | null }> => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/email-code/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      const data = await res.json();
      if (!res.ok) return { error: { message: data.error || 'Code check failed' } };
      persistSession(data.token, data.user);
      return { error: null };
    } catch {
      return { error: { message: 'Network error' } };
    }
  }, [persistSession]);

  const sendLinkCode = useCallback(async (phoneNumber: string) => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/link-telegram/sendCode`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ phoneNumber }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { error: { message: data.error || 'Failed to send code' }, data: null };
      }
      return {
        error: null,
        data: {
          phoneCodeHash: data.phoneCodeHash as string,
          timeout: data.timeout as number,
          tempToken: data.tempToken as string,
        },
      };
    } catch {
      return { error: { message: 'Network error' }, data: null };
    }
  }, []);

  const verifyLinkCode = useCallback(
    async (
      phoneNumber: string,
      phoneCode: string,
      phoneCodeHash: string,
      tempToken: string
    ) => {
      const same = sameAccount();
      try {
        const res = await fetch(`${BASE_URL}/api/auth/link-telegram/verify`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ phoneNumber, phoneCode, phoneCodeHash, tempToken }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { error: { message: data.error || 'Verification failed' }, data: null };
        }
        if (data.requiresPassword) {
          return {
            error: null,
            data: { requiresPassword: true, tempToken: data.tempToken as string },
          };
        }
        renewSession(same, data);
        return { error: null, data: { user: data.user } };
      } catch {
        return { error: { message: 'Network error' }, data: null };
      }
    },
    [renewSession]
  );

  const verifyLink2FA = useCallback(
    async (password: string, tempToken: string) => {
      const same = sameAccount();
      try {
        const res = await fetch(`${BASE_URL}/api/auth/link-telegram/verify`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ password, tempToken }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { error: { message: data.error || '2FA verification failed' } };
        }
        renewSession(same, data);
        return { error: null };
      } catch {
        return { error: { message: 'Network error' } };
      }
    },
    [renewSession]
  );

  /** Link by QR code: a login URL to draw, then a long poll that says when it was scanned. */
  const startLinkQr = useCallback(async (): Promise<{ id: string; url: string } | { error: string }> => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/link-telegram/qr`, { method: 'POST', headers: authHeaders() });
      const data = await res.json();
      return res.ok ? data : { error: data.error || "Couldn't get a code from Telegram. Try again." };
    } catch {
      return { error: "Couldn't reach VoidBox. Check your connection and try again." };
    }
  }, []);

  const waitLinkQr = useCallback(async (id: string, url: string): Promise<LinkQrState> => {
    const same = sameAccount();
      try {
      const res = await fetch(`${BASE_URL}/api/auth/link-telegram/qr/wait`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ id, url }) });
      if (!res.ok) return { state: 'offline' };
      const data = await res.json();
      if (data.state === 'linked') renewSession(same, data);
      return data;
    } catch {
      return { state: 'offline' };
    }
  }, [renewSession]);

  const cancelLinkQr = useCallback((id: string) => {
    void fetch(`${BASE_URL}/api/auth/link-telegram/qr/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() }).catch(() => {});
  }, []);

  const unlinkTelegram = useCallback(async () => {
    const same = sameAccount();
      try {
      const res = await fetch(`${BASE_URL}/api/auth/link-telegram`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) return { error: { message: data.error || 'Failed to unlink' } };
      renewSession(same, data);
      return { error: null };
    } catch {
      return { error: { message: 'Network error' } };
    }
  }, [renewSession]);

  const changeName = useCallback(
    async (firstName: string, lastName?: string) => {
      const same = sameAccount();
      try {
        const res = await fetch(`${BASE_URL}/api/auth/change-name`, {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ firstName, lastName }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { error: { message: data.error || 'Failed to update name' } };
        }
        renewSession(same, data);
        return { error: null, user: data.user as User };
      } catch {
        return { error: { message: 'Network error' } };
      }
    },
    [renewSession]
  );

  const requestPasswordChange = useCallback(async () => {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/request-password-change`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        return { error: { message: data.error || 'Failed to send password reset link' } };
      }
      return { error: null, message: data.message };
    } catch {
      return { error: { message: 'Network error' } };
    }
  }, []);

  const signOut = useCallback(async () => {
    const token = localStorage.getItem(TOKEN_KEY);
    dropSession();
    setUser(null);
    if (token) void endOnServer(token);
    return { error: null };
  }, []);

  const syncFolders = (folders: string[]) => {
    const token = localStorage.getItem('voidbox_token');
    if (user && token) persistSession(token, { ...user, folders });
  };

  return {
    syncFolders,
    user,
    loading,
    signUp,
    signIn,
    checkEmail,
    resendVerification,
    requestMagicLink,
    verifyEmailCode,
    setSecureUpload,
    unlinkTelegram,
    sendLinkCode,
    verifyLinkCode,
    verifyLink2FA,
    startLinkQr,
    waitLinkQr,
    cancelLinkQr,
    changeName,
    requestPasswordChange,
    signOut,
  };
}
