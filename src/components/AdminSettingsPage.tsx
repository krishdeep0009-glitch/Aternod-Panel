import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Cpu,
  KeyRound,
  LayoutGrid,
  Palette,
  RefreshCw,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AccentColor,
  AdminNodeSnapshot,
  PlatformSettings,
  UserPublic,
  UserRole,
} from '../../shared/types.ts';

type AdminSettingsSection =
  | 'branding'
  | 'runtime'
  | 'appearance'
  | 'authentication'
  | 'users'
  | 'system';

interface AdminSettingsPageProps {
  currentUser: UserPublic;
  settings: PlatformSettings;
  liveSnapshot: AdminNodeSnapshot | null;
  onSnapshotUpdate: (snapshot: AdminNodeSnapshot) => void;
  onSettingsUpdate: (settings: PlatformSettings) => void;
  onUserUpdated: (token: string, user: UserPublic) => void;
  onBackToApp: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const SECTION_NAV: Array<{
  id: AdminSettingsSection;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'branding', label: 'Branding', icon: <LayoutGrid className="w-4 h-4" /> },
  { id: 'runtime', label: 'Runtime', icon: <Cpu className="w-4 h-4" /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette className="w-4 h-4" /> },
  { id: 'authentication', label: 'Authentication', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'users', label: 'Users', icon: <Users className="w-4 h-4" /> },
  { id: 'system', label: 'System', icon: <RefreshCw className="w-4 h-4" /> },
];

export function AdminSettingsPage({
  currentUser,
  settings,
  liveSnapshot,
  onSnapshotUpdate,
  onSettingsUpdate,
  onUserUpdated,
  onBackToApp,
  onNotify,
}: AdminSettingsPageProps) {
  const [section, setSection] = useState<AdminSettingsSection>('branding');
  const [form, setForm] = useState<PlatformSettings>(settings);
  const [saving, setSaving] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Admin credentials state
  const [credForm, setCredForm] = useState({
    currentPassword: '',
    newUsername: currentUser.username,
    newEmail: currentUser.email,
    newPassword: '',
  });
  const [savingCreds, setSavingCreds] = useState(false);

  // Create user state
  const [newUserForm, setNewUserForm] = useState<{
    username: string;
    email: string;
    password: string;
    role: UserRole;
  }>({ username: '', email: '', password: '', role: 'user' });

  // Reset panel state
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resettingPanel, setResettingPanel] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (!liveSnapshot) {
      api
        .getAdminNode()
        .then((snap) => onSnapshotUpdate(snap))
        .catch((err) => onNotify((err as Error).message, true));
    }
  }, []);

  async function savePartialSettings(patch: Partial<PlatformSettings>, successMsg: string) {
    setSaving(true);
    try {
      const res = await api.updateAdminSettings(patch);
      onSnapshotUpdate(res.snapshot);
      onSettingsUpdate(res.settings);
      setForm(res.settings);
      onNotify(successMsg);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.2 * 1024 * 1024) {
      onNotify('Logo image must be under 1.2 MB', true);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setForm((prev) => ({ ...prev, panelLogo: dataUrl }));
      await savePartialSettings({ panelLogo: dataUrl }, 'Updated panel logo');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleSaveCredentials(e: React.FormEvent) {
    e.preventDefault();
    setSavingCreds(true);
    try {
      const res = await api.changeCredentials(credForm);
      onUserUpdated(res.token, res.user);
      setCredForm({
        currentPassword: '',
        newUsername: res.user.username,
        newEmail: res.user.email,
        newPassword: '',
      });
      onNotify('Updated administrator credentials');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingCreds(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      const snap = await api.adminCreateUser(newUserForm);
      onSnapshotUpdate(snap);
      setNewUserForm({ username: '', email: '', password: '', role: 'user' });
      onNotify('Created user account');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleToggleRole(u: UserPublic) {
    const nextRole: UserRole = u.role === 'admin' ? 'user' : 'admin';
    try {
      const snap = await api.adminSetUserRole(u.id, nextRole);
      onSnapshotUpdate(snap);
      onNotify(`Updated ${u.username} role to ${nextRole}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDeleteUser(u: UserPublic) {
    try {
      const snap = await api.adminDeleteUser(u.id);
      onSnapshotUpdate(snap);
      onNotify(`Deleted user ${u.username} and released IP lock`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleResetPanel(mode: 'servers' | 'everything') {
    if (resetConfirmText.trim().toUpperCase() !== 'RESET') {
      onNotify('Type RESET in the confirmation box first', true);
      return;
    }
    setResettingPanel(true);
    try {
      const snap = await api.adminResetPanel(mode);
      onSnapshotUpdate(snap);
      onSettingsUpdate(snap.settings);
      setForm(snap.settings);
      setResetConfirmText('');
      onNotify(
        mode === 'everything'
          ? 'Full panel reset completed'
          : 'All servers and workspaces deleted & reset'
      );
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setResettingPanel(false);
    }
  }

  const users = liveSnapshot?.users || [];
  const activeLabel = SECTION_NAV.find((s) => s.id === section)?.label || 'Branding';

  return (
    <div className="min-h-screen obsidian-ambient-bg text-slate-100 flex">
      {/* Dedicated Admin Panel Sidebar */}
      <aside className="w-60 sm:w-64 bg-[#0B0A0B]/95 backdrop-blur-md border-r border-white/[0.08] flex flex-col justify-between shrink-0">
        <div>
          <div className="h-14 px-5 border-b border-white/[0.07] flex items-center">
            <span className="font-display text-sm font-bold tracking-wider text-white">
              ADMIN <span className="text-slate-400 font-normal">PANEL</span>
            </span>
          </div>

          <div className="px-3 pt-5 pb-2">
            <div className="px-3 pb-2 text-[11px] font-mono uppercase tracking-wider text-slate-500">
              Settings
            </div>

            <nav className="space-y-1">
              {SECTION_NAV.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white/[0.07] text-white'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className={active ? 'text-red-400' : 'text-slate-500'}>
                      {item.icon}
                    </span>
                    <span className="uppercase tracking-wider font-mono text-[11px]">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="p-4 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={onBackToApp}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-mono uppercase tracking-wider text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Back to App</span>
          </button>
        </div>
      </aside>

      {/* Main Dedicated Admin Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-8 border-b border-white/[0.07] bg-[#0B0A0B]/75 backdrop-blur-md flex items-center justify-between gap-4">
          <h1 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
            {activeLabel}
          </h1>
          <button
            type="button"
            onClick={onBackToApp}
            className="px-3.5 py-1.5 rounded-lg bg-[#141519] hover:bg-[#1C1E24] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to App</span>
          </button>
        </header>

        <main className="flex-1 p-6 lg:p-10 max-w-3xl w-full mx-auto space-y-6">
          {section === 'branding' && (
            <div className="rounded-xl border border-white/[0.08] bg-[#121316]/95 p-6 space-y-6 shadow-xl shadow-black/40">
              <div className="flex items-center gap-2.5">
                <LayoutGrid className="w-4 h-4 text-red-400" />
                <h2 className="font-display text-base font-semibold text-white">Branding</h2>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  savePartialSettings({ panelName: form.panelName }, 'Saved panel name');
                }}
                className="space-y-2"
              >
                <label className="block text-xs font-medium text-slate-300">Panel Name</label>
                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={32}
                    value={form.panelName}
                    onChange={(e) => setForm({ ...form, panelName: e.target.value })}
                    className="flex-1 px-4 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm text-white focus:outline-none focus:border-red-500"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors"
                  >
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>

              <div className="space-y-2.5 pt-1">
                <label className="block text-xs font-medium text-slate-300">Panel Logo</label>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="w-14 h-14 rounded-lg bg-[#191A1E] border border-white/[0.08] flex items-center justify-center overflow-hidden shrink-0">
                    {form.panelLogo ? (
                      <img
                        src={form.panelLogo}
                        alt={form.panelName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <LayoutGrid className="w-6 h-6 text-slate-500" />
                    )}
                  </div>

                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="px-4 py-2.5 rounded-lg bg-[#191A1E] hover:bg-[#22242A] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Logo</span>
                  </button>

                  {form.panelLogo && (
                    <button
                      type="button"
                      onClick={() => {
                        setForm({ ...form, panelLogo: '' });
                        savePartialSettings({ panelLogo: '' }, 'Removed custom logo');
                      }}
                      className="px-3.5 py-2.5 rounded-lg border border-white/[0.08] text-xs text-slate-400 hover:text-red-300 whitespace-nowrap"
                    >
                      Remove Logo
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  We recommend a square image, PNG or JPG format, at least 256×256px.
                </p>
              </div>
            </div>
          )}

          {section === 'runtime' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                savePartialSettings(
                  {
                    nodeName: form.nodeName,
                    defaultRamMb: Number(form.defaultRamMb),
                    defaultCpuCores: Number(form.defaultCpuCores),
                    defaultDiskMb: Number(form.defaultDiskMb),
                    hibernationHours: Number(form.hibernationHours),
                    hibernationDeleteHours: Number(form.hibernationDeleteHours),
                    wakeOnJoinEnabled: form.wakeOnJoinEnabled,
                  },
                  'Saved runtime & quota configuration'
                );
              }}
              className="rounded-xl border border-white/[0.08] bg-[#121316]/95 p-6 space-y-5 shadow-xl shadow-black/40"
            >
              <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
                <div className="flex items-center gap-2.5">
                  <Cpu className="w-4 h-4 text-red-400" />
                  <h2 className="font-display text-base font-semibold text-white">
                    Runtime &amp; Free Quotas
                  </h2>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Local Node Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={form.nodeName}
                    onChange={(e) => setForm({ ...form, nodeName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Default Free RAM (MB)
                  </label>
                  <input
                    type="number"
                    min={512}
                    max={65536}
                    value={form.defaultRamMb}
                    onChange={(e) => setForm({ ...form, defaultRamMb: Number(e.target.value) })}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm font-mono text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Default Free CPU (vCore)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={form.defaultCpuCores}
                    onChange={(e) => setForm({ ...form, defaultCpuCores: Number(e.target.value) })}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm font-mono text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Default Free Disk (MB)
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={262144}
                    value={form.defaultDiskMb}
                    onChange={(e) => setForm({ ...form, defaultDiskMb: Number(e.target.value) })}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm font-mono text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Auto-Hibernation Idle Timeout (Hours)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={72}
                    value={form.hibernationHours}
                    onChange={(e) =>
                      setForm({ ...form, hibernationHours: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm font-mono text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Hibernation Auto-Delete Timeout (Hours)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={form.hibernationDeleteHours}
                    onChange={(e) =>
                      setForm({ ...form, hibernationDeleteHours: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm font-mono text-white tabular-nums"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-4 p-4 rounded-lg bg-[#191A1E] border border-white/[0.07] cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-slate-100">
                    Wake-on-Join Standby Listener
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Automatically wakes hibernating servers back online when a Minecraft client connects.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.wakeOnJoinEnabled}
                  onChange={(e) =>
                    setForm({ ...form, wakeOnJoinEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-red-600"
                />
              </label>
            </form>
          )}

          {section === 'appearance' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                savePartialSettings(
                  { tagline: form.tagline, accentColor: form.accentColor },
                  'Saved appearance settings'
                );
              }}
              className="rounded-xl border border-white/[0.08] bg-[#121316]/95 p-6 space-y-5 shadow-xl shadow-black/40"
            >
              <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
                <div className="flex items-center gap-2.5">
                  <Palette className="w-4 h-4 text-red-400" />
                  <h2 className="font-display text-base font-semibold text-white">Appearance</h2>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Panel Tagline
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={form.tagline}
                  onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-2">
                  Accent Color
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {(['blue', 'emerald', 'cyan', 'amber', 'rose'] as AccentColor[]).map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setForm({ ...form, accentColor: color })}
                      className={`px-4 py-2 rounded-lg border text-xs capitalize transition-colors ${
                        form.accentColor === color
                          ? 'bg-[#22242A] border-red-500/50 text-white font-medium'
                          : 'bg-[#191A1E] border-white/[0.08] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {color}
                    </button>
                  ))}
                </div>
              </div>
            </form>
          )}

          {section === 'authentication' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-white/[0.08] bg-[#121316]/95 p-6 space-y-4 shadow-xl shadow-black/40">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-white">
                      IP Protection Policy
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Restrict new free account registrations to 1 account per client IP address.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !form.enforceIpLimit;
                      setForm({ ...form, enforceIpLimit: next });
                      savePartialSettings(
                        { enforceIpLimit: next },
                        next ? 'Enabled 1-account-per-IP lock' : 'Disabled IP registration lock'
                      );
                    }}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      form.enforceIpLimit
                        ? 'bg-red-600 text-white hover:bg-red-500'
                        : 'bg-[#191A1E] border border-white/[0.08] text-slate-300'
                    }`}
                  >
                    {form.enforceIpLimit ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleSaveCredentials}
                className="rounded-xl border border-white/[0.08] bg-[#121316]/95 p-6 space-y-4 shadow-xl shadow-black/40"
              >
                <div className="flex items-center gap-2.5 border-b border-white/[0.07] pb-3">
                  <KeyRound className="w-4 h-4 text-red-400" />
                  <h2 className="font-display text-base font-semibold text-white">
                    Administrator Credentials
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Current Password
                    </label>
                    <input
                      type="password"
                      required
                      value={credForm.currentPassword}
                      onChange={(e) =>
                        setCredForm({ ...credForm, currentPassword: e.target.value })
                      }
                      placeholder="Current password"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Admin Username
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={24}
                      value={credForm.newUsername}
                      onChange={(e) => setCredForm({ ...credForm, newUsername: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Admin Email
                    </label>
                    <input
                      type="email"
                      required
                      value={credForm.newEmail}
                      onChange={(e) => setCredForm({ ...credForm, newEmail: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      New Password (optional)
                    </label>
                    <input
                      type="password"
                      minLength={5}
                      value={credForm.newPassword}
                      onChange={(e) => setCredForm({ ...credForm, newPassword: e.target.value })}
                      placeholder="Leave blank to keep current"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-sm text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingCreds}
                  className="px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                >
                  {savingCreds ? 'Updating...' : 'Save Credentials'}
                </button>
              </form>
            </div>
          )}

          {section === 'users' && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateUser}
                className="rounded-xl border border-white/[0.08] bg-[#121316]/95 p-6 space-y-4 shadow-xl shadow-black/40"
              >
                <div className="flex items-center gap-2 text-sm font-display font-semibold text-white">
                  <UserPlus className="w-4 h-4 text-red-400" />
                  <span>Create Account</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Username"
                    value={newUserForm.username}
                    onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-[#191A1E] border border-white/[0.08] text-xs text-white"
                  />
                  <input
                    type="email"
                    required
                    placeholder="Email"
                    value={newUserForm.email}
                    onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-[#191A1E] border border-white/[0.08] text-xs text-white"
                  />
                  <input
                    type="password"
                    required
                    minLength={5}
                    placeholder="Password"
                    value={newUserForm.password}
                    onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-[#191A1E] border border-white/[0.08] text-xs text-white"
                  />
                  <select
                    value={newUserForm.role}
                    onChange={(e) =>
                      setNewUserForm({
                        ...newUserForm,
                        role: e.target.value === 'admin' ? 'admin' : 'user',
                      })
                    }
                    className="px-3 py-2 rounded-lg bg-[#191A1E] border border-white/[0.08] text-xs text-white"
                  >
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap"
                  >
                    Create
                  </button>
                </div>
              </form>

              <div className="rounded-xl border border-white/[0.08] bg-[#121316]/95 overflow-hidden shadow-xl shadow-black/40">
                <div className="px-5 py-3.5 border-b border-white/[0.07] text-xs font-semibold text-white">
                  Registered Users ({users.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-xs text-slate-400">
                        <th className="py-2.5 px-5 font-medium">Username</th>
                        <th className="py-2.5 px-5 font-medium">Email</th>
                        <th className="py-2.5 px-5 font-medium">Role</th>
                        <th className="py-2.5 px-5 font-medium">IP</th>
                        <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] text-xs">
                      {users.map((u) => (
                        <tr key={u.id} className="hover:bg-white/[0.03]">
                          <td className="py-2.5 px-5 font-medium text-slate-100">{u.username}</td>
                          <td className="py-2.5 px-5 text-slate-300">{u.email}</td>
                          <td className="py-2.5 px-5">
                            <span className={u.role === 'admin' ? 'text-red-400 font-medium' : 'text-slate-400'}>
                              {u.role === 'admin' ? 'Admin' : 'User'}
                            </span>
                          </td>
                          <td className="py-2.5 px-5 font-mono text-slate-300 tabular-nums">
                            {u.registeredIp}
                          </td>
                          <td className="py-2.5 px-5 text-right">
                            {u.id !== currentUser.id ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleToggleRole(u)}
                                  className="px-2.5 py-1 rounded bg-[#191A1E] border border-white/[0.08] text-xs text-slate-200 hover:bg-[#23252C]"
                                >
                                  {u.role === 'admin' ? 'Demote' : 'Make Admin'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  title="Delete user & release IP lock"
                                  className="p-1.5 text-slate-400 hover:text-red-400"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-500">Current</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {section === 'system' && (
            <div className="rounded-xl border border-red-500/25 bg-[#121316]/95 p-6 space-y-4 shadow-xl shadow-black/40">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="w-4 h-4 text-red-400" />
                <h2 className="font-display text-base font-semibold text-white">
                  System Reset &amp; Cleanup
                </h2>
              </div>
              <p className="text-xs text-slate-400">
                Servers hibernating for {settings.hibernationDeleteHours}h (2 days default) auto-delete automatically. You can also wipe all servers or perform a full factory reset here.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <input
                  type="text"
                  value={resetConfirmText}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  placeholder='Type "RESET" to confirm'
                  className="px-3.5 py-2.5 rounded-lg bg-[#191A1E] border border-white/[0.08] text-xs font-mono text-white w-52 focus:outline-none focus:border-red-500"
                />
                <button
                  type="button"
                  disabled={resettingPanel || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                  onClick={() => handleResetPanel('servers')}
                  className="px-4 py-2.5 rounded-lg bg-amber-600/90 hover:bg-amber-500 disabled:opacity-40 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Reset All Servers
                </button>
                <button
                  type="button"
                  disabled={resettingPanel || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                  onClick={() => handleResetPanel('everything')}
                  className="px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Factory Reset Everything
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
