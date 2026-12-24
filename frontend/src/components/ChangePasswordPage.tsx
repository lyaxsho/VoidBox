import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import './modals.css';
import { Lock, Eye, EyeOff, Check, KeyRound } from './icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { dropSession } from '../hooks/useAuth';
import { useToast } from './Toast';

const BASE_URL = (import.meta.env.VITE_BACKEND_URL || 'http://localhost:4000/api').replace(/\/api$/, '');

function scorePassword(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string; color: string; hint: string } {
  if (!pw) return { score: 0, label: '', color: '', hint: '' };
  let score = 0;
  const length = pw.length;
  const hasLower = /[a-z]/.test(pw);
  const hasUpper = /[A-Z]/.test(pw);
  const hasDigit = /\d/.test(pw);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pw);
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  if (length >= 8) score++;
  if (length >= 12) score++;
  if (variety >= 2) score++;
  if (variety >= 3) score++;
  if (variety === 4 && length >= 12) score = 4;
  if (/^[a-zA-Z]+$/.test(pw) && length < 12) score = Math.min(score, 1);
  if (/^(password|qwerty|12345|admin|letmein)/i.test(pw)) score = 0;
  const presets: Array<{ label: string; color: string; hint: string }> = [
    { label: 'Too weak', color: 'bg-neutral-500', hint: 'Add length and variety.' },
    { label: 'Weak', color: 'bg-neutral-500', hint: 'Mix letters, numbers, symbols.' },
    { label: 'Fair', color: 'bg-neutral-500', hint: 'Make it 12+ chars or add symbols.' },
    { label: 'Strong', color: 'bg-neutral-500', hint: 'Looks good.' },
    { label: 'Excellent', color: 'bg-neutral-500', hint: '' },
  ];
  const s = Math.min(4, score) as 0 | 1 | 2 | 3 | 4;
  return { score: s, ...presets[s] };
}

const ChangePasswordPage: React.FC = () => {
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  // Read once, then out of the address bar and the browser's history.
  const [token] = useState(() => new URLSearchParams(location.search).get('token'));
  useEffect(() => { if (token && location.search) window.history.replaceState(window.history.state, '', window.location.pathname); }, [token, location.search]);

  useEffect(() => {
    if (!token) {
      setError('Missing verification token. Make sure the link from your email is correct.');
    }
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await fetch(`${BASE_URL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      setLoading(false);

      if (!res.ok) {
        setError(data.error || 'Failed to update password.');
      } else {
        setSuccess(true);
        dropSession(); // the new password ended every login, this one too
        toast.success('Password updated successfully!');
        setTimeout(() => {
          navigate('/');
        }, 6000);
      }
    } catch {
      setLoading(false);
      setError('Network error. Please try again.');
    }
  };

  const inputClass =
    'w-full py-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white font-medium placeholder-neutral-400 dark:placeholder-neutral-600 focus:outline-none focus:border-neutral-500 dark:focus:border-neutral-500 transition-colors text-base pl-9 pr-10';

  return (
    <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-black px-4 py-12">
      <motion.div
        initial={{ scale: 0.96, opacity: 0, y: 8 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        className="w-full max-w-md vb-glass-strong rounded-2xl overflow-hidden p-8"
        style={{ fontFamily: 'Inter, sans-serif' }}
      >
        <div className="text-center mb-8">
          <h1 className="text-3xl font-light text-neutral-900 dark:text-white mb-2">
            Change Password
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 font-medium">
            Enter your new password below.
          </p>
        </div>

        <AnimatePresence mode="wait">
          {success ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="text-center space-y-4 py-4"
            >
              <div className="w-12 h-12 bg-neutral-500/10 text-neutral-500 rounded-full flex items-center justify-center mx-auto text-xl font-bold"><Check size={22} /></div>
              <p className="text-sm text-neutral-700 dark:text-neutral-300">
                Your password is changed. Sign in again on your devices, and make new tokens in Settings, Developer, if you use the CLI or scripts.
              </p>
            </motion.div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="p-3 bg-neutral-500/15 border border-neutral-500/30 text-neutral-500 rounded-xl text-sm font-medium text-center">
                  {error}
                </div>
              )}

              {token && (
                <>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-300 dark:text-neutral-700" size={15} />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      name="password"
                      autoComplete="new-password"
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="New password (min 8 chars)"
                      required
                      className={inputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-300 dark:text-neutral-700 hover:text-neutral-500 dark:hover:text-neutral-400 transition-colors"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>

                  {password && (() => {
                    const s = scorePassword(password);
                    return (
                      <div className="px-1 space-y-1.5">
                        <div className="flex gap-1">
                          {[0, 1, 2, 3].map((i) => (
                            <div
                              key={i}
                              className={`flex-1 h-1 rounded-full transition-colors ${
                                i < s.score ? s.color : 'bg-neutral-200 dark:bg-white/10'
                              }`}
                            />
                          ))}
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className={`font-semibold ${
                            s.score >= 3 ? 'text-neutral-600 dark:text-neutral-400'
                            : s.score === 2 ? 'text-neutral-600 dark:text-neutral-400'
                            : 'text-neutral-600 dark:text-neutral-400'
                          }`}>{s.label}</span>
                          <span className="text-neutral-500 dark:text-neutral-500">{s.hint}</span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-300 dark:text-neutral-700" size={15} />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      name="confirmPassword"
                      autoComplete="new-password"
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Confirm new password"
                      required
                      className={inputClass}
                    />
                  </div>

                  <div className="vbm">
                    <p className="vbm-note"><KeyRound size={16} /><span>This signs you out everywhere and ends your access tokens. The CLI and your scripts will need new ones.</span></p>
                  </div>

                  <motion.button
                    type="submit"
                    disabled={loading || !password || !confirmPassword}
                    className="w-full py-3.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-black text-base font-bold disabled:opacity-40 transition-opacity mt-2"
                    whileTap={{ scale: 0.98 }}
                    whileHover={{ scale: 1.01 }}
                  >
                    {loading ? 'Updating password…' : 'Update Password'}
                  </motion.button>
                </>
              )}
            </form>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
};

export default ChangePasswordPage;
