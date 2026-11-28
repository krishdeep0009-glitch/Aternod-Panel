import React, { useEffect, useState } from 'react';
import {
  Server,
  Lock,
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Globe,
  Cpu,
} from 'lucide-react';
import { api, type BootstrapStatus } from '../lib/api.ts';
import type { PlatformSettings, UserPublic } from '../../shared/types.ts';

interface AuthViewProps {
  settings: PlatformSettings;
  onAuthenticated: (token: string, user: UserPublic) => void;
}

export function AuthView({ settings, onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getBootstrapStatus()
      .then((status) => {
        setBootstrap(status);
        if (!status.ipAlreadyRegistered) {
          setMode('register');
        }
      })
      .catch(() => {
        // Ignore initial probe error
      });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await api.register({ username, email, password });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.login({ identifier, password });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const ramGb = (settings.defaultRamMb / 1024).toFixed(settings.defaultRamMb % 1024 === 0 ? 0 : 1);
  const diskGb = (settings.defaultDiskMb / 1024).toFixed(settings.defaultDiskMb % 1024 === 0 ? 0 : 1);

  return (
    <div className="min-h-screen bg-[#070A10] obsidian-grid-bg text-slate-100 flex flex-col justify-between">
      <header className="border-b border-slate-800/80 bg-[#070A10]/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 shrink-0">
            {settings.panelLogo && (
              <img
                src={settings.panelLogo}
                alt={settings.panelName}
                className="w-7 h-7 rounded-md object-cover border border-white/10"
              />
            )}
            <span className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0">
              {settings.panelName}
            </span>
          </div>
          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-400">
            <span className="whitespace-nowrap shrink-0">Paper · Purpur · Forge · Fabric</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="whitespace-nowrap shrink-0">1-Click Modrinth Plugins</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="whitespace-nowrap shrink-0">{settings.hibernationHours}h Auto-Hibernation</span>
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError(null);
              }}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0D131F] hover:bg-[#131B2B] text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              {mode === 'login' ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          {/* Left Column: Hardware Allocation & Infrastructure */}
          <div className="lg:col-span-6 flex flex-col justify-between py-2 space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-blue-400 tracking-wide">
                {settings.tagline}
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 leading-tight [text-wrap:balance]">
                Dedicated Paper, Purpur, Spigot, Forge &amp; Fabric hosting on {settings.nodeName}.
              </h1>
              <p className="text-sm sm:text-base text-slate-400 leading-relaxed max-w-xl">
                Launch your server with full custom plugin and JAR uploads, live WebSocket console
                streaming, custom IP & playit.gg tunneling, and automatic {settings.hibernationHours}-hour
                inactivity hibernation.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-4 border-t border-b border-slate-800/80 py-6">
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums">{ramGb} GB</div>
                <div className="text-xs text-slate-400 mt-1">Allocated RAM</div>
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums">
                  {settings.defaultCpuCores} vCore
                </div>
                <div className="text-xs text-slate-400 mt-1">Dedicated CPU</div>
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums">{diskGb} GB</div>
                <div className="text-xs text-slate-400 mt-1">Disk Workspace</div>
              </div>
            </div>

            <div className="space-y-3.5 text-sm text-slate-400">
              <div className="flex items-start gap-3">
                <Server className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
                <span>
                  Automatic setup for <span className="text-slate-200">server.properties</span>,
                  Aikar JVM flags, and custom <span className="text-slate-200">.jar</span> uploads.
                </span>
              </div>
              <div className="flex items-start gap-3">
                <Globe className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                <span>
                  Dedicated server IP & upload page to bind custom IPs or import{' '}
                  <span className="font-mono text-slate-200">playit.toml</span>.
                </span>
              </div>
              <div className="flex items-start gap-3">
                <Cpu className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                <span>
                  {settings.enforceIpLimit ? (
                    <>
                      One free account per IP (<span className="font-mono text-slate-300 tabular-nums">{bootstrap?.detectedIp || '...'}</span>).
                    </>
                  ) : (
                    <span>Open registration enabled by administrator.</span>
                  )}{' '}
                  Admins sign in via <span className="font-mono text-slate-200">admin</span>.
                </span>
              </div>
            </div>
          </div>

          {/* Right Column: Auth Card */}
          <div className="lg:col-span-6 obsidian-panel rounded-2xl p-8 flex flex-col justify-center">
            <div className="flex items-center gap-1 p-1 bg-[#070A10] border border-slate-800/90 rounded-lg mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-[#131B2B] text-slate-50 border border-slate-700/80'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-[#131B2B] text-slate-50 border border-slate-700/80'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Register Account
              </button>
            </div>

            {mode === 'register' && bootstrap?.enforceIpLimit && bootstrap?.ipAlreadyRegistered && (
              <div className="mb-5 px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                <span>
                  An account is already registered from IP{' '}
                  <span className="font-mono tabular-nums">{bootstrap.detectedIp}</span>. Sign in to
                  manage your server.
                </span>
              </div>
            )}

            {error && (
              <div className="mb-5 px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Username
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={24}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="steve_ops"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="player@example.com"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 transition-colors"
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Username or Email
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="admin or player@example.com"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={5}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white flex items-center justify-center gap-2 transition-colors"
              >
                <span>
                  {loading
                    ? 'Authenticating...'
                    : mode === 'register'
                      ? `Create Account & Claim ${ramGb} GB Server`
                      : 'Sign In to Panel'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-800/60 py-4 px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>{settings.panelName} · {settings.nodeName}</span>
          <span>{ramGb} GB RAM · {settings.defaultCpuCores} vCore · {diskGb} GB Disk</span>
        </div>
      </footer>
    </div>
  );
}
