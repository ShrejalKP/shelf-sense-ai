import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { Eye, EyeOff, Layers, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import type { AuthUser } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface AuthViewProps {
  needsSetup: boolean;
  sessionNotice?: string | null;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthView({ needsSetup, sessionNotice, onAuthenticated }: AuthViewProps) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('Store Owner');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setError('Please enter your username.');
      return;
    }

    if (needsSetup) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters and include letters and numbers.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (needsSetup) {
        const res = await api.setupOwner({
          username: cleanUsername,
          displayName: displayName.trim() || 'Store Owner',
          password,
        });
        onAuthenticated(res.user);
      } else {
        const res = await api.login({
          username: cleanUsername,
          password,
        });
        onAuthenticated(res.user);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-10 text-slate-100">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute left-1/4 top-1/4 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute bottom-1/4 right-1/4 h-72 w-72 rounded-full bg-violet-500/10 blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="relative w-full max-w-md rounded-2xl border border-slate-800/90 bg-slate-950/90 p-7 backdrop-blur-xl shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        <div className="flex items-center gap-3 border-b border-slate-800/90 pb-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-500 text-slate-950 shadow-[0_0_20px_rgba(56,189,248,0.28)]">
            <Layers className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight text-slate-100">
              ShelfSense AI
            </h1>
            <p className="text-xs text-slate-400">
              AI Smart Inventory Expiry and Waste Predictor
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
            {needsSetup ? <UserCheck className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            <span>{needsSetup ? 'Initial Store Owner Setup' : 'Store Owner Sign In'}</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            {needsSetup
              ? 'Create the primary store owner account to lock inventory, sales, financial reports, and AI advisor access.'
              : 'Sign in with your store owner credentials to access inventory, billing, reports, and Gemini AI insights.'}
          </p>
        </div>

        {sessionNotice && !error && (
          <div className="mt-4 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            {sessionNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {needsSetup && (
            <div>
              <label htmlFor="auth-display-name" className="block text-xs font-medium text-slate-300">
                Owner / Store Name
              </label>
              <input
                id="auth-display-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Ramesh Kirana Store"
                className="mt-1.5 w-full rounded-lg border border-slate-700/90 bg-slate-900/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                required
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-username" className="block text-xs font-medium text-slate-300">
              Username
            </label>
            <input
              id="auth-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={needsSetup ? 'Choose owner username (e.g., owner)' : 'Enter username'}
              className="mt-1.5 w-full rounded-lg border border-slate-700/90 bg-slate-900/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
              Password
            </label>
            <div className="relative mt-1.5">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'Min 8 chars, letters & numbers' : 'Enter password'}
                className="w-full rounded-lg border border-slate-700/90 bg-slate-900/90 py-2.5 pl-3.5 pr-10 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {needsSetup && (
            <div>
              <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-slate-300">
                Confirm Password
              </label>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="mt-1.5 w-full rounded-lg border border-slate-700/90 bg-slate-900/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                required
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.22)] transition-transform hover:brightness-105 active:scale-[0.99] disabled:opacity-60"
          >
            {submitting
              ? needsSetup
                ? 'Creating Owner Account...'
                : 'Signing In...'
              : needsSetup
                ? 'Create Owner Account & Enter'
                : 'Sign In to Dashboard'}
          </button>
        </form>

        <div className="mt-5 flex items-center gap-2 border-t border-slate-800/80 pt-4 text-[11px] text-slate-400">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            Protected with server-side HttpOnly sessions, bcrypt password hashing, and CSRF verification.
          </span>
        </div>
      </motion.div>
    </div>
  );
}
