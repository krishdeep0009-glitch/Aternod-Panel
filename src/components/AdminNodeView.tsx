import React, { useEffect, useState } from 'react';
import {
  Server,
  Cpu,
  HardDrive,
  Activity,
  Clock,
  Network,
  Plus,
  X,
  Play,
  Square,
  RotateCw,
  Trash2,
  Sliders,
  Users,
  Palette,
  KeyRound,
  ExternalLink,
  UserPlus,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AccentColor,
  AdminNodeSnapshot,
  PlatformSettings,
  ServerWithMetrics,
  UserPublic,
  UserRole,
} from '../../shared/types.ts';

interface AdminNodeViewProps {
  currentUser: UserPublic;
  liveSnapshot: AdminNodeSnapshot | null;
  initialSubTab?: AdminSubTab;
  onSnapshotUpdate: (snapshot: AdminNodeSnapshot) => void;
  onSettingsUpdate: (settings: PlatformSettings) => void;
  onUserUpdated: (token: string, user: UserPublic) => void;
  onInspectServer: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type AdminSubTab = 'node' | 'users' | 'customization' | 'security';

function formatNodeUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  return `${h}h ${m}m`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function AdminNodeView({
  currentUser,
  liveSnapshot,
  initialSubTab = 'node',
  onSnapshotUpdate,
  onSettingsUpdate,
  onUserUpdated,
  onInspectServer,
  onNotify,
}: AdminNodeViewProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [loading, setLoading] = useState(!liveSnapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add Wings Node state
  const [showAddNode, setShowAddNode] = useState(false);
  const [addingNode, setAddingNode] = useState(false);
  const [nodeForm, setNodeForm] = useState({
    name: '',
    fqdn: '',
    daemonPort: 8080,
    location: 'Remote Wings Node',
    totalCpuCores: 4,
    totalRamGb: 16,
    totalDiskGb: 100,
  });

  // Quota editing state
  const [editingQuota, setEditingQuota] = useState<{
    id: string;
    name: string;
    ramLimitMb: number;
    cpuCores: number;
    diskLimitMb: number;
  } | null>(null);

  // Create user state
  const [newUserForm, setNewUserForm] = useState<{
    username: string;
    email: string;
    password: string;
    role: UserRole;
  }>({ username: '', email: '', password: '', role: 'user' });

  // Customization form state
  const [settingsForm, setSettingsForm] = useState<PlatformSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Panel reset confirmation state
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resettingPanel, setResettingPanel] = useState(false);

  // Admin credentials state
  const [credForm, setCredForm] = useState({
    currentPassword: '',
    newUsername: currentUser.username,
    newEmail: currentUser.email,
    newPassword: '',
  });
  const [savingCreds, setSavingCreds] = useState(false);

  function fetchNodeSnapshot() {
    setLoading(true);
    setLoadError(null);
    api
      .getAdminNode()
      .then((snap) => {
        onSnapshotUpdate(snap);
        setSettingsForm(snap.settings);
      })
      .catch((err) => {
        const msg = (err as Error).message;
        setLoadError(msg);
        onNotify(msg, true);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    fetchNodeSnapshot();
  }, []);

  useEffect(() => {
    if (!liveSnapshot) return;
    if (!settingsForm) {
      setSettingsForm(liveSnapshot.settings);
    }
  }, [liveSnapshot?.node.cpuLoadPercent, liveSnapshot?.node.usedRamMb]);

  async function handleAddWingsNode(e: React.FormEvent) {
    e.preventDefault();
    setAddingNode(true);
    try {
      const res = await api.adminCreateNode({
        name: nodeForm.name,
        fqdn: nodeForm.fqdn,
        daemonPort: Number(nodeForm.daemonPort),
        location: nodeForm.location,
        totalCpuCores: Number(nodeForm.totalCpuCores),
        totalRamMb: Number(nodeForm.totalRamGb) * 1024,
        totalDiskMb: Number(nodeForm.totalDiskGb) * 1024,
      });
      onSnapshotUpdate(res.snapshot);
      setShowAddNode(false);
      setNodeForm({
        name: '',
        fqdn: '',
        daemonPort: 8080,
        location: 'Remote Wings Node',
        totalCpuCores: 4,
        totalRamGb: 16,
        totalDiskGb: 100,
      });
      onNotify('Added Wings node to cluster');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setAddingNode(false);
    }
  }

  async function handleDeleteWingsNode(nodeId: string, nodeName: string) {
    try {
      const snap = await api.adminDeleteNode(nodeId);
      onSnapshotUpdate(snap);
      onNotify(`Removed node "${nodeName}"`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleAdminPower(
    serverId: string,
    action: 'start' | 'stop' | 'restart' | 'wake'
  ) {
    setBusyId(serverId);
    try {
      const snap = await api.adminServerPower(serverId, action);
      onSnapshotUpdate(snap);
      onNotify(`Executed ${action} on server`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveQuota(e: React.FormEvent) {
    e.preventDefault();
    if (!editingQuota) return;
    try {
      const snap = await api.adminUpdateServerQuota(editingQuota.id, {
        name: editingQuota.name,
        ramLimitMb: Number(editingQuota.ramLimitMb),
        cpuCores: Number(editingQuota.cpuCores),
        diskLimitMb: Number(editingQuota.diskLimitMb),
      });
      onSnapshotUpdate(snap);
      setEditingQuota(null);
      onNotify('Updated server quota allocation');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDeleteServer(serverId: string, name: string) {
    try {
      const snap = await api.adminDeleteServer(serverId);
      onSnapshotUpdate(snap);
      onNotify(`Deleted server "${name}"`);
    } catch (err) {
      onNotify((err as Error).message, true);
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

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    try {
      const res = await api.updateAdminSettings(settingsForm);
      onSnapshotUpdate(res.snapshot);
      onSettingsUpdate(res.settings);
      setSettingsForm(res.settings);
      onNotify('Saved panel branding & node configuration');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleResetPanel(mode: 'servers' | 'everything') {
    if (resetConfirmText.trim().toUpperCase() !== 'RESET') {
      onNotify('Type RESET in the confirmation box before wiping panel data', true);
      return;
    }
    setResettingPanel(true);
    try {
      const snap = await api.adminResetPanel(mode);
      onSnapshotUpdate(snap);
      onSettingsUpdate(snap.settings);
      setSettingsForm(snap.settings);
      setResetConfirmText('');
      onNotify(
        mode === 'everything'
          ? 'Full panel reset completed: all servers, user accounts, and settings reset'
          : 'All servers and workspaces deleted & reset'
      );
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setResettingPanel(false);
    }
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
      onNotify('Updated admin credentials');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingCreds(false);
    }
  }

  if (loading && !liveSnapshot) {
    return (
      <div className="obsidian-panel rounded-xl p-8 text-center text-sm text-slate-400">
        Loading local node telemetry...
      </div>
    );
  }

  if (!liveSnapshot) {
    return (
      <div className="obsidian-panel rounded-xl p-8 text-center space-y-3">
        <p className="text-sm text-red-300">
          {loadError || 'Unable to load node telemetry.'}
        </p>
        <button
          type="button"
          onClick={fetchNodeSnapshot}
          className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  const { node, servers, users } = liveSnapshot;
  const clusterNodes = liveSnapshot.nodes && liveSnapshot.nodes.length > 0 ? liveSnapshot.nodes : [node];

  return (
    <div className="space-y-6">
      {currentUser.mustChangePassword && (
        <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>
            You are signed in with the default <span className="font-mono">admin</span> password.
            Update your admin username and password in Admin Security.
          </span>
          <button
            type="button"
            onClick={() => setSubTab('security')}
            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium whitespace-nowrap"
          >
            Change Password Now
          </button>
        </div>
      )}

      {/* Admin Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0D131F] border border-slate-800/90 rounded-xl">
          {[
            { id: 'node' as const, label: 'Nodes & Servers', icon: <Server className="w-3.5 h-3.5" /> },
            { id: 'users' as const, label: 'Users & IP Locks', icon: <Users className="w-3.5 h-3.5" /> },
            { id: 'customization' as const, label: 'Panel Customization', icon: <Palette className="w-3.5 h-3.5" /> },
            { id: 'security' as const, label: 'Admin Account', icon: <KeyRound className="w-3.5 h-3.5" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                subTab === tab.id
                  ? 'bg-[#131B2B] text-white border border-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {subTab === 'node' && (
        <>
          {/* Nodes Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-white tracking-tight">
                Nodes
              </h2>
              <p className="text-sm text-slate-400 mt-0.5">
                Monitor and manage execution environments.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddNode((v) => !v)}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-lg shadow-red-950/30"
            >
              {showAddNode ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showAddNode ? 'Close Form' : 'Add Wings Node'}</span>
            </button>
          </div>

          {/* Add Wings Node Inline Form */}
          {showAddNode && (
            <form
              onSubmit={handleAddWingsNode}
              className="rounded-xl border border-red-500/25 bg-[#101318]/95 p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-semibold text-white">
                    Register Wings Execution Node
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Attach an external Wings daemon node with custom CPU, RAM, and storage capacity.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    Node Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="eu-west-wings-01"
                    value={nodeForm.name}
                    onChange={(e) => setNodeForm({ ...nodeForm, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    FQDN / Host IP
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="node1.example.net"
                    value={nodeForm.fqdn}
                    onChange={(e) => setNodeForm({ ...nodeForm, fqdn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    Wings Port
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    required
                    value={nodeForm.daemonPort}
                    onChange={(e) => setNodeForm({ ...nodeForm, daemonPort: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    Location / Description
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Frankfurt, DE"
                    value={nodeForm.location}
                    onChange={(e) => setNodeForm({ ...nodeForm, location: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    CPU Cores
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={256}
                    required
                    value={nodeForm.totalCpuCores}
                    onChange={(e) =>
                      setNodeForm({ ...nodeForm, totalCpuCores: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    Total Memory (GB)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1024}
                    required
                    value={nodeForm.totalRamGb}
                    onChange={(e) =>
                      setNodeForm({ ...nodeForm, totalRamGb: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                    Total Disk (GB)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    required
                    value={nodeForm.totalDiskGb}
                    onChange={(e) =>
                      setNodeForm({ ...nodeForm, totalDiskGb: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-slate-100 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    disabled={addingNode}
                    className="flex-1 py-2 px-4 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                  >
                    {addingNode ? 'Creating...' : 'Create Node'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Node Cards */}
          <div className="space-y-4">
            {clusterNodes.map((n) => {
              const cpuPct = Math.min(100, Math.max(0, Math.round(n.cpuLoadPercent)));
              const ramPct = Math.min(
                100,
                Math.max(0, Math.round((n.usedRamMb / Math.max(1, n.totalRamMb)) * 100))
              );
              const diskPct = Math.min(
                100,
                Math.max(0, Math.round((n.usedDiskMb / Math.max(1, n.totalDiskMb)) * 100))
              );
              const serversOnNode = servers.filter((s) => (s.nodeId || 'local-node') === n.id).length;

              return (
                <div
                  key={n.id}
                  className="rounded-xl border border-white/[0.08] bg-[#101318]/90 p-5 space-y-5 shadow-lg shadow-black/30"
                >
                  {/* Node Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-center text-red-400 shrink-0">
                        <Activity className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-display text-base font-bold text-white">
                          {n.isBuiltin ? `Built-in Node (${n.name})` : n.name}
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5 font-mono">
                          {n.fqdn || n.hostname} — {n.location}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-6">
                      <div>
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                          NODE STATUS
                        </div>
                        <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                          <span>ONLINE</span>
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                          UPTIME
                        </div>
                        <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-mono text-slate-200 tabular-nums">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          <span>{formatNodeUptime(n.uptimeSeconds)}</span>
                        </div>
                      </div>

                      {!n.isBuiltin && (
                        <button
                          type="button"
                          onClick={() => handleDeleteWingsNode(n.id, n.name)}
                          title="Remove Wings Node"
                          className="p-2 rounded-lg bg-[#090B0E] hover:bg-red-950/60 border border-white/[0.07] text-slate-400 hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 4 Inset Telemetry Tiles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {/* CPU */}
                    <div className="rounded-lg bg-[#090B0E]/90 border border-white/[0.06] p-4 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                          <Cpu className="w-3.5 h-3.5 text-red-400" />
                          <span>CPU</span>
                        </span>
                        <span className="font-mono text-sm font-semibold text-white tabular-nums">
                          {cpuPct}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full bg-red-500 transition-all duration-300"
                          style={{ width: `${cpuPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums">
                        <span>{n.totalCpuCores} Cores</span>
                        <span>{cpuPct}% Used</span>
                      </div>
                    </div>

                    {/* MEMORY */}
                    <div className="rounded-lg bg-[#090B0E]/90 border border-white/[0.06] p-4 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                          <Activity className="w-3.5 h-3.5 text-red-400" />
                          <span>MEMORY</span>
                        </span>
                        <span className="font-mono text-sm font-semibold text-white tabular-nums">
                          {ramPct}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full bg-red-500 transition-all duration-300"
                          style={{ width: `${ramPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums">
                        <span>{(n.usedRamMb / 1024).toFixed(1)} GB</span>
                        <span>{(n.totalRamMb / 1024).toFixed(1)} GB</span>
                      </div>
                    </div>

                    {/* DISK */}
                    <div className="rounded-lg bg-[#090B0E]/90 border border-white/[0.06] p-4 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                          <HardDrive className="w-3.5 h-3.5 text-red-400" />
                          <span>DISK</span>
                        </span>
                        <span className="font-mono text-sm font-semibold text-white tabular-nums">
                          {diskPct}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full bg-red-500 transition-all duration-300"
                          style={{ width: `${diskPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums">
                        <span>{(n.usedDiskMb / 1024).toFixed(1)} GB</span>
                        <span>{(n.totalDiskMb / 1024).toFixed(1)} GB</span>
                      </div>
                    </div>

                    {/* NETWORK */}
                    <div className="rounded-lg bg-[#090B0E]/90 border border-white/[0.06] p-4 flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                          <Network className="w-3.5 h-3.5 text-red-400" />
                          <span>NETWORK</span>
                        </span>
                      </div>
                      {n.isBuiltin || n.networkRxBytes > 0 || n.networkTxBytes > 0 ? (
                        <div className="space-y-1.5">
                          <div className="rounded-md bg-[#111419] border border-white/[0.05] px-3 py-1.5 flex items-center justify-between text-xs font-mono">
                            <span className="text-slate-400">
                              <span className="text-blue-400 mr-1.5">↓</span>Inbound
                            </span>
                            <span className="text-slate-100 tabular-nums">
                              {formatBytes(n.networkRxBytes)}
                            </span>
                          </div>
                          <div className="rounded-md bg-[#111419] border border-white/[0.05] px-3 py-1.5 flex items-center justify-between text-xs font-mono">
                            <span className="text-slate-400">
                              <span className="text-emerald-400 mr-1.5">↑</span>Outbound
                            </span>
                            <span className="text-slate-100 tabular-nums">
                              {formatBytes(n.networkTxBytes)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="rounded-md bg-[#111419] border border-white/[0.05] px-3 py-1.5 flex items-center justify-between text-xs font-mono">
                            <span className="text-slate-400">Daemon</span>
                            <span className="text-slate-100 tabular-nums truncate max-w-[140px]">
                              {n.fqdn}:{n.daemonPort || 8080}
                            </span>
                          </div>
                          <div className="rounded-md bg-[#111419] border border-white/[0.05] px-3 py-1.5 flex items-center justify-between text-xs font-mono">
                            <span className="text-slate-400">Servers</span>
                            <span className="text-slate-100 tabular-nums">
                              {serversOnNode} Assigned
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Inline Quota Editor Modal/Bar */}
          {editingQuota && (
            <form
              onSubmit={handleSaveQuota}
              className="obsidian-panel border-blue-500/40 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Server Name</label>
                <input
                  type="text"
                  required
                  value={editingQuota.name}
                  onChange={(e) => setEditingQuota({ ...editingQuota, name: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">RAM Limit (MB)</label>
                <input
                  type="number"
                  min={512}
                  max={65536}
                  value={editingQuota.ramLimitMb}
                  onChange={(e) =>
                    setEditingQuota({ ...editingQuota, ramLimitMb: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">vCore CPU</label>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={editingQuota.cpuCores}
                  onChange={(e) =>
                    setEditingQuota({ ...editingQuota, cpuCores: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Disk Limit (MB)</label>
                <input
                  type="number"
                  min={1024}
                  max={262144}
                  value={editingQuota.diskLimitMb}
                  onChange={(e) =>
                    setEditingQuota({ ...editingQuota, diskLimitMb: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
                >
                  Save Quota
                </button>
                <button
                  type="button"
                  onClick={() => setEditingQuota(null)}
                  className="py-1.5 px-3 rounded-lg border border-slate-700 text-xs text-slate-300"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Per-Server Real CPU & RAM Table */}
          <div className="obsidian-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800/90 flex items-center justify-between bg-[#0A0F1A]">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                All Servers on {node.name} ({servers.length})
              </h3>
              <span className="text-xs text-slate-400">Full admin control, quota override & console access</span>
            </div>

            {servers.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No user servers have been provisioned on {node.name} yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800/80 text-xs text-slate-400 bg-[#0A0F1A]">
                      <th className="py-2.5 px-4 font-medium">Server</th>
                      <th className="py-2.5 px-4 font-medium">Owner</th>
                      <th className="py-2.5 px-4 font-medium">Software</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">CPU</th>
                      <th className="py-2.5 px-4 font-medium text-right">RAM</th>
                      <th className="py-2.5 px-4 font-medium text-right">Disk</th>
                      <th className="py-2.5 px-4 font-medium text-right">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-xs">
                    {servers.map((srv) => {
                      const statusColor =
                        srv.status === 'online'
                          ? 'text-emerald-400'
                          : srv.status === 'hibernating' || srv.status === 'starting'
                            ? 'text-amber-400'
                            : 'text-slate-400';

                      return (
                        <tr key={srv.id} className="hover:bg-[#131B2B] transition-colors">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-100">{srv.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              :{srv.port} · {srv.playit.publicAddress || 'local bind'}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-slate-300">{srv.ownerUsername}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-300">
                            {srv.software} {srv.version}
                          </td>
                          <td className={`py-2.5 px-4 font-medium capitalize ${statusColor}`}>
                            <div>{srv.status}</div>
                            {srv.status === 'hibernating' && (
                              <div className="font-mono text-[10px] text-amber-400/80 font-normal">
                                Del in{' '}
                                {Math.max(
                                  0,
                                  Math.ceil(
                                    (srv.metrics.hibernationDeleteThresholdMs -
                                      srv.metrics.hibernationElapsedMs) /
                                      3600000
                                  )
                                )}
                                h
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                            {srv.metrics.cpuPercent.toFixed(1)}%
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                            {srv.metrics.ramUsedMb} / {srv.ramLimitMb} MB
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                            {srv.metrics.diskUsedMb.toFixed(1)} / {srv.diskLimitMb} MB
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onInspectServer(srv)}
                                title="Open Server Panel"
                                className="px-2 py-1 rounded bg-[#070A10] hover:bg-blue-950/60 border border-slate-800 text-blue-300 inline-flex items-center gap-1"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Manage</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingQuota({
                                    id: srv.id,
                                    name: srv.name,
                                    ramLimitMb: srv.ramLimitMb,
                                    cpuCores: srv.cpuCores,
                                    diskLimitMb: srv.diskLimitMb,
                                  })
                                }
                                title="Edit Quotas"
                                className="p-1.5 rounded bg-[#070A10] hover:bg-slate-800 border border-slate-800 text-slate-300"
                              >
                                <Sliders className="w-3.5 h-3.5" />
                              </button>
                              {srv.status === 'online' || srv.status === 'starting' ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyId === srv.id}
                                    onClick={() => handleAdminPower(srv.id, 'restart')}
                                    title="Restart"
                                    className="p-1.5 rounded bg-[#070A10] hover:bg-slate-800 border border-slate-800 text-slate-300"
                                  >
                                    <RotateCw className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyId === srv.id}
                                    onClick={() => handleAdminPower(srv.id, 'stop')}
                                    title="Force Stop"
                                    className="p-1.5 rounded bg-[#070A10] hover:bg-red-950/60 border border-slate-800 text-red-400"
                                  >
                                    <Square className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === srv.id}
                                  onClick={() =>
                                    handleAdminPower(srv.id, srv.status === 'hibernating' ? 'wake' : 'start')
                                  }
                                  title="Start / Wake"
                                  className="p-1.5 rounded bg-[#070A10] hover:bg-emerald-950/60 border border-slate-800 text-emerald-400"
                                >
                                  <Play className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteServer(srv.id, srv.name)}
                                title="Delete Server"
                                className="p-1.5 rounded bg-[#070A10] hover:bg-red-950/60 border border-slate-800 text-slate-400 hover:text-red-400"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {subTab === 'users' && (
        <div className="space-y-6">
          {/* Create User / Admin Form */}
          <form
            onSubmit={handleCreateUser}
            className="obsidian-panel rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-display font-semibold text-slate-100">
              <UserPlus className="w-4 h-4 text-blue-400" />
              <span>Create User or Co-Admin Account</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <input
                type="text"
                required
                placeholder="Username"
                value={newUserForm.username}
                onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100"
              />
              <input
                type="email"
                required
                placeholder="Email"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100"
              />
              <input
                type="password"
                required
                minLength={5}
                placeholder="Password"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100"
              />
              <select
                value={newUserForm.role}
                onChange={(e) =>
                  setNewUserForm({
                    ...newUserForm,
                    role: e.target.value === 'admin' ? 'admin' : 'user',
                  })
                }
                className="px-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100"
              >
                <option value="user">Standard User</option>
                <option value="admin">Administrator</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
              >
                Create Account
              </button>
            </div>
          </form>

          {/* Users & IP Table */}
          <div className="obsidian-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800/90 flex items-center justify-between bg-[#0A0F1A]">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Registered Accounts & IP Locks ({users.length})
              </h3>
              <span className="text-xs text-slate-400">
                Promote/demote roles or delete accounts to release IP locks
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-xs text-slate-400 bg-[#0A0F1A]">
                    <th className="py-2.5 px-4 font-medium">Username</th>
                    <th className="py-2.5 px-4 font-medium">Email</th>
                    <th className="py-2.5 px-4 font-medium">Role</th>
                    <th className="py-2.5 px-4 font-medium">Registered IP</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#131B2B] transition-colors">
                      <td className="py-2.5 px-4 font-medium text-slate-100">{u.username}</td>
                      <td className="py-2.5 px-4 text-slate-300">{u.email}</td>
                      <td className="py-2.5 px-4">
                        <span className={u.role === 'admin' ? 'text-blue-400 font-medium' : 'text-slate-400'}>
                          {u.role === 'admin' ? 'Admin' : 'User'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-300 tabular-nums">{u.registeredIp}</td>
                      <td className="py-2.5 px-4 text-right">
                        {u.id !== currentUser.id ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleRole(u)}
                              className="px-2.5 py-1 rounded bg-[#070A10] hover:bg-slate-800 border border-slate-800 text-xs text-slate-200"
                            >
                              {u.role === 'admin' ? 'Demote to User' : 'Make Admin'}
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
                          <span className="text-slate-500">Current Session</span>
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

      {subTab === 'customization' && settingsForm && (
        <form onSubmit={handleSaveSettings} className="obsidian-panel rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Panel Branding & Global Node Customization
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Rename your hosting panel, customize the node display name, accent color, and default free server quotas.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
            >
              {savingSettings ? 'Saving...' : 'Save Customization'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Panel / Hosting Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={32}
                value={settingsForm.panelName}
                onChange={(e) => setSettingsForm({ ...settingsForm, panelName: e.target.value })}
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Node Display Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={32}
                value={settingsForm.nodeName}
                onChange={(e) => setSettingsForm({ ...settingsForm, nodeName: e.target.value })}
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Landing Tagline
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={settingsForm.tagline}
                onChange={(e) => setSettingsForm({ ...settingsForm, tagline: e.target.value })}
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Accent Color Theme
              </label>
              <div className="flex items-center gap-2">
                {(['blue', 'emerald', 'cyan', 'amber', 'rose'] as AccentColor[]).map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setSettingsForm({ ...settingsForm, accentColor: color })}
                    className={`px-3 py-1.5 rounded-lg border text-xs capitalize ${
                      settingsForm.accentColor === color
                        ? 'bg-[#131B2B] border-white/40 text-white'
                        : 'bg-[#070A10] border-slate-800 text-slate-400'
                    }`}
                  >
                    {color}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Auto-Hibernation Idle Timeout (Hours)
              </label>
              <input
                type="number"
                min={1}
                max={72}
                value={settingsForm.hibernationHours}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, hibernationHours: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Hibernation Auto-Delete Timeout (Hours, 48 = 2 Days)
              </label>
              <input
                type="number"
                min={1}
                max={720}
                value={settingsForm.hibernationDeleteHours}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    hibernationDeleteHours: Number(e.target.value),
                  })
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Default Free RAM Limit (MB)
              </label>
              <input
                type="number"
                min={512}
                max={65536}
                value={settingsForm.defaultRamMb}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, defaultRamMb: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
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
                value={settingsForm.defaultCpuCores}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, defaultCpuCores: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Default Free Disk Limit (MB)
              </label>
              <input
                type="number"
                min={1024}
                max={262144}
                value={settingsForm.defaultDiskMb}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, defaultDiskMb: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100"
              />
            </div>

            <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[#070A10] border border-slate-800 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  Wake-on-Join Standby Listener
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Automatically wakes hibernating servers back online when a player joins.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settingsForm.wakeOnJoinEnabled}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, wakeOnJoinEnabled: e.target.checked })
                }
                className="rounded border-slate-700 bg-slate-900 accent-blue-500"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[#070A10] border border-slate-800 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  Enforce One Account Per IP
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Blocks duplicate free registrations from the same client IP address.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settingsForm.enforceIpLimit}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, enforceIpLimit: e.target.checked })
                }
                className="rounded border-slate-700 bg-slate-900 accent-blue-500"
              />
            </label>
          </div>

          <div className="pt-5 border-t border-slate-800/90 space-y-3">
            <div>
              <h4 className="font-display text-sm font-semibold text-red-300">
                Reset Panel Servers &amp; Data
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Servers hibernating for {settingsForm.hibernationDeleteHours}h (2 days default) auto-delete automatically. You can also force a full panel reset here.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder='Type "RESET" to confirm'
                className="px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100 w-52 focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                disabled={resettingPanel || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                onClick={() => handleResetPanel('servers')}
                className="px-4 py-2 rounded-lg bg-amber-600/90 hover:bg-amber-500 disabled:opacity-40 text-xs font-medium text-white whitespace-nowrap"
              >
                Reset All Servers
              </button>
              <button
                type="button"
                disabled={resettingPanel || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                onClick={() => handleResetPanel('everything')}
                className="px-4 py-2 rounded-lg bg-red-600/90 hover:bg-red-500 disabled:opacity-40 text-xs font-medium text-white whitespace-nowrap"
              >
                Factory Reset Everything
              </button>
            </div>
          </div>
        </form>
      )}

      {subTab === 'security' && (
        <form onSubmit={handleSaveCredentials} className="obsidian-panel rounded-xl p-6 max-w-xl space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-100">
              Admin Account Credentials
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Update your administrator username, email, or password anytime.
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Current Password
              </label>
              <input
                type="password"
                required
                value={credForm.currentPassword}
                onChange={(e) => setCredForm({ ...credForm, currentPassword: e.target.value })}
                placeholder="Enter current password"
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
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
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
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
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                New Password (leave blank to keep current)
              </label>
              <input
                type="password"
                minLength={5}
                value={credForm.newPassword}
                onChange={(e) => setCredForm({ ...credForm, newPassword: e.target.value })}
                placeholder="Minimum 5 characters"
                className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingCreds}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
          >
            {savingCreds ? 'Updating...' : 'Save Admin Credentials'}
          </button>
        </form>
      )}
    </div>
  );
}
