import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Terminal,
  FolderOpen,
  Sliders,
  Package,
  Cpu,
  Activity,
  LogOut,
  Trash2,
  Menu,
  X,
  LayoutGrid,
  Server,
  Plus,
  Settings,
  User,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { api, getAuthToken, setAuthToken } from './lib/api.ts';
import { AuthView } from './components/AuthView.tsx';
import { InstancesDashboard } from './components/InstancesDashboard.tsx';
import { CreateServerWizard } from './components/CreateServerWizard.tsx';
import { ConsoleView } from './components/ConsoleView.tsx';
import { FileManagerView } from './components/FileManagerView.tsx';
import { PropertiesView } from './components/PropertiesView.tsx';
import { PluginsView } from './components/PluginsView.tsx';
import { OptimizationView } from './components/OptimizationView.tsx';
import { AdminNodeView } from './components/AdminNodeView.tsx';
import { AdminSettingsPage } from './components/AdminSettingsPage.tsx';
import { AccountView } from './components/AccountView.tsx';
import type {
  AdminNodeSnapshot,
  ConsoleLogLine,
  PlatformSettings,
  ServerWithMetrics,
  UserPublic,
  WSMessage,
} from '../shared/types.ts';

type WorkspaceTab =
  | 'overview'
  | 'servers'
  | 'deploy'
  | 'console'
  | 'files'
  | 'properties'
  | 'plugins'
  | 'optimization'
  | 'admin-node'
  | 'admin-settings'
  | 'account';

const DEFAULT_SETTINGS: PlatformSettings = {
  panelName: 'AetherNode',
  tagline: 'Free 24/7 Minecraft Node Control Plane',
  accentColor: 'blue',
  nodeName: 'local node',
  defaultRamMb: 6144,
  defaultCpuCores: 2,
  defaultDiskMb: 8192,
  hibernationHours: 6,
  hibernationDeleteHours: 48,
  wakeOnJoinEnabled: true,
  enforceIpLimit: true,
};

const ACCENT_CLASSES: Record<PlatformSettings['accentColor'], string> = {
  blue: 'text-blue-400',
  emerald: 'text-emerald-400',
  cyan: 'text-cyan-400',
  amber: 'text-amber-400',
  rose: 'text-rose-400',
};

export default function App() {
  const [settings, setSettings] = useState<PlatformSettings>(DEFAULT_SETTINGS);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [servers, setServers] = useState<ServerWithMetrics[]>([]);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [supportedVersions, setSupportedVersions] = useState<string[]>([
    '1.21.4',
    '1.21.1',
    '1.20.4',
    '1.20.1',
    '1.19.4',
    '1.18.2',
  ]);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('servers');
  const [consoleLogs, setConsoleLogs] = useState<Record<string, ConsoleLogLine[]>>({});
  const [adminSnapshot, setAdminSnapshot] = useState<AdminNodeSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError: boolean } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeServer =
    servers.find((s) => s.id === selectedServerId) || servers[0] || null;

  function notify(text: string, isError: boolean = false) {
    setToast({ text, isError });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  }

  useEffect(() => {
    api
      .getPublicSettings()
      .then((res) => setSettings(res.settings))
      .catch(() => {
        // Fallback to default settings
      });
  }, []);

  useEffect(() => {
    document.title = `${settings.panelName} — Minecraft Hosting & ${settings.nodeName}`;
  }, [settings.panelName, settings.nodeName]);

  async function loadUserServers(currentUser: UserPublic) {
    try {
      const res = await api.listServers(currentUser.role === 'admin' ? 'all' : undefined);
      setServers(res.servers);
      if (res.servers.length > 0 && !selectedServerId) {
        setSelectedServerId(res.servers[0].id);
      }
      if (res.supportedVersions.length > 0) {
        setSupportedVersions(res.supportedVersions);
      }
    } catch (err) {
      notify((err as Error).message, true);
    }
  }

  function handleAuthenticated(token: string, authedUser: UserPublic) {
    setAuthToken(token);
    setUser(authedUser);
    setActiveTab('servers');
  }

  function handleLogout() {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setAuthToken(null);
    setUser(null);
    setServers([]);
    setSelectedServerId(null);
    setConsoleLogs({});
    setAdminSnapshot(null);
  }

  useEffect(() => {
    if (!user) return;
    loadUserServers(user);
    if (user.role === 'admin') {
      api
        .getAdminNode()
        .then((snap) => setAdminSnapshot(snap))
        .catch(() => {
          // Handled inside AdminNodeView if needed
        });
    }
  }, [user?.id]);

  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) return;

    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      if (closedByEffect) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token!)}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        if (activeServer) {
          ws.send(JSON.stringify({ action: 'subscribe:server', serverId: activeServer.id }));
        }
        if (user?.role === 'admin') {
          ws.send(JSON.stringify({ action: 'subscribe:admin' }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WSMessage;
          if (msg.type === 'console:history' && msg.serverId) {
            setConsoleLogs((prev) => ({
              ...prev,
              [msg.serverId!]: msg.payload as ConsoleLogLine[],
            }));
          } else if (msg.type === 'console:line' && msg.serverId) {
            const line = msg.payload as ConsoleLogLine;
            setConsoleLogs((prev) => {
              const existing = prev[msg.serverId!] || [];
              if (existing.some((l) => l.id === line.id)) return prev;
              const next = [...existing, line].slice(-400);
              return { ...prev, [msg.serverId!]: next };
            });
          } else if (msg.type === 'server:update' && msg.serverId) {
            const updated = msg.payload as ServerWithMetrics;
            setServers((prev) =>
              prev.map((s) => (s.id === updated.id ? updated : s))
            );
          } else if (msg.type === 'server:deleted') {
            if (msg.serverId) {
              setServers((prev) => prev.filter((s) => s.id !== msg.serverId));
              setSelectedServerId((curr) => (curr === msg.serverId ? null : curr));
              setConsoleLogs((prev) => {
                const next = { ...prev };
                delete next[msg.serverId!];
                return next;
              });
              const reason = (msg.payload as { reason?: string } | undefined)?.reason;
              if (reason) {
                notify(`Server removed: ${reason}`);
              }
            } else {
              setServers([]);
              setSelectedServerId(null);
              setConsoleLogs({});
              notify('Panel servers were reset by administrator');
            }
          } else if (msg.type === 'node:update') {
            setAdminSnapshot(msg.payload as AdminNodeSnapshot);
          } else if (msg.type === 'settings:update') {
            setSettings(msg.payload as PlatformSettings);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByEffect) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    }

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [user?.id, activeServer?.id]);

  function handleSendCommand(cmd: string) {
    if (!activeServer) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ action: 'console:command', serverId: activeServer.id, command: cmd })
      );
    } else {
      api.sendCommand(activeServer.id, cmd).catch((err) => notify((err as Error).message, true));
    }
  }

  async function handleDeleteServer() {
    if (!activeServer) return;
    try {
      await api.deleteServer(activeServer.id);
      setServers((prev) => prev.filter((s) => s.id !== activeServer.id));
      setSelectedServerId(null);
      setConsoleLogs((prev) => {
        const next = { ...prev };
        delete next[activeServer.id];
        return next;
      });
      setActiveTab('servers');
      notify('Server workspace deleted');
    } catch (err) {
      notify((err as Error).message, true);
    }
  }

  if (!user) {
    return <AuthView settings={settings} onAuthenticated={handleAuthenticated} />;
  }

  const accentText = ACCENT_CLASSES[settings.accentColor] || 'text-teal-400';
  const isServerSubTab =
    activeTab === 'console' ||
    activeTab === 'files' ||
    activeTab === 'properties' ||
    activeTab === 'plugins' ||
    activeTab === 'optimization';

  const serverNavItems: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
    { id: 'console', label: 'Console', icon: <Terminal className="w-4 h-4" /> },
    { id: 'files', label: 'File Manager', icon: <FolderOpen className="w-4 h-4" /> },
    { id: 'properties', label: 'Properties', icon: <Sliders className="w-4 h-4" /> },
    {
      id: 'plugins',
      label:
        activeServer?.software === 'Forge' || activeServer?.software === 'Fabric'
          ? 'Mods'
          : 'Plugins',
      icon: <Package className="w-4 h-4" />,
    },
    { id: 'optimization', label: 'Optimization', icon: <Cpu className="w-4 h-4" /> },
  ];

  const breadcrumbTrail = (() => {
    if (activeTab === 'overview') return ['Overview'];
    if (activeTab === 'servers') return ['Servers'];
    if (activeTab === 'deploy') return ['Servers', 'Deploy Server'];
    if (activeTab === 'admin-node') return ['Nodes', settings.nodeName];
    if (activeTab === 'admin-settings') return ['Admin Settings'];
    if (activeTab === 'account') return ['My Account'];
    const tabLabel = serverNavItems.find((i) => i.id === activeTab)?.label || 'Console';
    return ['Servers', activeServer?.name || 'Instance', tabLabel];
  })();

  function navigateTo(tab: WorkspaceTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  if (activeTab === 'admin-settings' && user.role === 'admin') {
    return (
      <>
        {toast && (
          <div
            className={`fixed top-4 right-4 z-50 px-4 py-2.5 rounded-lg border text-xs flex items-center gap-3 shadow-xl ${
              toast.isError
                ? 'bg-red-950/95 border-red-500/40 text-red-100'
                : 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <AdminSettingsPage
          currentUser={user}
          settings={settings}
          liveSnapshot={adminSnapshot}
          onSnapshotUpdate={(snap) => {
            setAdminSnapshot(snap);
            setServers(snap.servers);
          }}
          onSettingsUpdate={(nextSettings) => setSettings(nextSettings)}
          onUserUpdated={(newToken, updatedUser) => {
            setAuthToken(newToken);
            setUser(updatedUser);
          }}
          onBackToApp={() => setActiveTab('servers')}
          onNotify={notify}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen obsidian-ambient-bg text-slate-100 flex">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 ${
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-64'
        } w-64 bg-[#07090C]/95 backdrop-blur-md border-r border-white/[0.08] flex flex-col justify-between transition-all duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0 overflow-y-auto">
          {/* Sidebar Brand Header */}
          <div className="h-14 px-4 border-b border-white/[0.07] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('servers')}
              className="flex items-center gap-2.5 min-w-0 text-left"
            >
              <div className="w-7 h-7 rounded-md bg-teal-600/20 border border-teal-500/40 flex items-center justify-center shrink-0 overflow-hidden">
                {settings.panelLogo ? (
                  <img
                    src={settings.panelLogo}
                    alt={settings.panelName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="font-display text-xs font-bold text-teal-300">
                    {settings.panelName.slice(0, 1).toUpperCase()}
                  </span>
                )}
              </div>
              {!sidebarCollapsed && (
                <span className="font-display text-sm font-bold tracking-tight text-slate-50 truncate">
                  {settings.panelName}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex p-1 text-slate-500 hover:text-slate-200"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Sidebar CTA */}
          <div className="p-3">
            <button
              type="button"
              onClick={() => navigateTo('deploy')}
              className="w-full py-2.5 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>Deploy Server</span>}
            </button>
          </div>

          <div className="px-3 pb-4 space-y-5">
            {/* Navigation Group */}
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 tracking-wide">
                  Navigation
                </div>
              )}
              <button
                type="button"
                onClick={() => navigateTo('overview')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'overview'
                    ? 'bg-teal-500/10 text-teal-300 border border-teal-500/25'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                <LayoutGrid className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Overview</span>}
              </button>

              <button
                type="button"
                onClick={() => navigateTo('servers')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'servers' || activeTab === 'deploy'
                    ? 'bg-teal-500/10 text-teal-300 border border-teal-500/25'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                <Server className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Servers</span>}
              </button>

              {user.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => navigateTo('admin-node')}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'admin-node'
                      ? 'bg-teal-500/10 text-teal-300 border border-teal-500/25'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                  }`}
                >
                  <Activity className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Nodes</span>}
                </button>
              )}
            </div>

            {/* Active Server Workspace Group — only visible when an instance is opened */}
            {activeServer && isServerSubTab && (
              <div className="space-y-1">
                {!sidebarCollapsed && (
                  <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 tracking-wide">
                    Instance Control
                  </div>
                )}
                {!sidebarCollapsed && servers.length > 1 && (
                  <div className="px-1 pb-1.5">
                    <select
                      value={activeServer.id}
                      onChange={(e) => {
                        setSelectedServerId(e.target.value);
                        if (!isServerSubTab) setActiveTab('console');
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0D1117] border border-white/10 text-xs text-slate-200"
                    >
                      {servers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.ownerUsername})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {serverNavItems.map((item) => {
                  const selected = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateTo(item.id)}
                      className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-white/[0.08] text-white border border-white/10'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className={selected ? accentText : 'text-slate-500'}>
                        {item.icon}
                      </span>
                      {!sidebarCollapsed && <span>{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Admin & Account Group */}
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 tracking-wide">
                  Account
                </div>
              )}
              {user.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => navigateTo('admin-settings')}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'admin-settings'
                      ? 'bg-teal-500/10 text-teal-300 border border-teal-500/25'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                  }`}
                >
                  <Settings className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Admin Settings</span>}
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateTo('account')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'account'
                    ? 'bg-teal-500/10 text-teal-300 border border-teal-500/25'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>My Account</span>}
              </button>
            </div>
          </div>
        </div>

        {/* Account Footer */}
        <div className="p-3 border-t border-white/[0.07] space-y-2.5 shrink-0">
          {activeServer && isServerSubTab && !sidebarCollapsed && (
            <button
              type="button"
              onClick={handleDeleteServer}
              className="w-full py-1.5 px-3 rounded-lg bg-[#0C0F14] hover:bg-red-950/50 border border-white/[0.08] text-xs text-slate-400 hover:text-red-300 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Instance</span>
            </button>
          )}

          <div className="flex items-center justify-between gap-2.5 px-2 py-1.5 rounded-lg bg-[#0C0F14] border border-white/[0.06]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-md bg-teal-600/25 border border-teal-500/30 flex items-center justify-center text-xs font-semibold text-teal-300 shrink-0">
                {user.username.slice(0, 1).toUpperCase()}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-100 truncate">{user.username}</div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {user.role === 'admin' ? 'Owner' : 'Free Tier'}
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-Zone Top Bar */}
        <header className="h-14 border-b border-white/[0.07] bg-[#090B0F]/75 backdrop-blur-md px-6 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-white/10 text-slate-300"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-400 truncate">
              <span className="font-mono text-slate-300 whitespace-nowrap">
                {settings.panelName}
              </span>
              {breadcrumbTrail.map((crumb, idx) => (
                <React.Fragment key={crumb + idx}>
                  <span className="text-slate-600" aria-hidden="true">
                    &gt;
                  </span>
                  <span
                    className={`truncate ${
                      idx === breadcrumbTrail.length - 1
                        ? 'text-slate-100 font-medium'
                        : 'text-slate-400'
                    }`}
                  >
                    {crumb}
                  </span>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {isServerSubTab ? (
              <button
                type="button"
                onClick={() => navigateTo('servers')}
                className="px-3.5 py-1.5 rounded-lg bg-[#12161E] hover:bg-[#19202C] border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors"
              >
                All Instances
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateTo('deploy')}
                className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors"
              >
                New Instance
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-6 max-w-6xl w-full mx-auto">
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className={`mb-5 px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between ${
                toast.isError
                  ? 'bg-red-500/10 border-red-500/30 text-red-200'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-slate-400 hover:text-slate-200 ml-4"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}

          <motion.div
            key={activeTab + (activeServer?.id || 'none')}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {(activeTab === 'overview' || activeTab === 'servers') && (
              <InstancesDashboard
                mode={activeTab}
                settings={settings}
                user={user}
                servers={servers}
                adminSnapshot={adminSnapshot}
                onSelectServer={(srv) => {
                  setSelectedServerId(srv.id);
                  setActiveTab('console');
                }}
                onNewInstance={() => setActiveTab('deploy')}
                onManageNode={() => setActiveTab('admin-node')}
                onServerUpdated={(srv) =>
                  setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                }
                onNotify={notify}
              />
            )}

            {activeTab === 'deploy' && (
              <CreateServerWizard
                settings={settings}
                supportedVersions={supportedVersions}
                existingServerCount={servers.filter((s) => s.ownerId === user.id).length}
                isAdmin={user.role === 'admin'}
                onCancel={() => setActiveTab('servers')}
                onCreated={(srv) => {
                  setServers((prev) => [srv, ...prev]);
                  setSelectedServerId(srv.id);
                  setActiveTab('console');
                  notify(`Provisioned ${srv.name} (${srv.software} ${srv.version}) on ${settings.nodeName}`);
                }}
              />
            )}

            {activeTab === 'admin-node' &&
              user.role === 'admin' && (
                <AdminNodeView
                  currentUser={user}
                  liveSnapshot={adminSnapshot}
                  initialSubTab="node"
                  onSnapshotUpdate={(snap) => {
                    setAdminSnapshot(snap);
                    setServers(snap.servers);
                  }}
                  onSettingsUpdate={(nextSettings) => setSettings(nextSettings)}
                  onUserUpdated={(newToken, updatedUser) => {
                    setAuthToken(newToken);
                    setUser(updatedUser);
                  }}
                  onInspectServer={(srv) => {
                    setSelectedServerId(srv.id);
                    setActiveTab('console');
                  }}
                  onNotify={notify}
                />
              )}

            {activeTab === 'account' && (
              <AccountView
                user={user}
                onUserUpdated={(newToken, updatedUser) => {
                  setAuthToken(newToken);
                  setUser(updatedUser);
                }}
                onNotify={notify}
              />
            )}

            {isServerSubTab &&
              (!activeServer ? (
                <CreateServerWizard
                  settings={settings}
                  supportedVersions={supportedVersions}
                  existingServerCount={0}
                  isAdmin={user.role === 'admin'}
                  onCancel={() => setActiveTab('servers')}
                  onCreated={(srv) => {
                    setServers((prev) => [srv, ...prev]);
                    setSelectedServerId(srv.id);
                    setActiveTab('console');
                    notify(`Provisioned ${srv.name} (${srv.software} ${srv.version}) on ${settings.nodeName}`);
                  }}
                />
              ) : (
                <>
                  {activeTab === 'console' && (
                    <ConsoleView
                      server={activeServer}
                      logs={consoleLogs[activeServer.id] || []}
                      wsConnected={wsConnected}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onSendCommand={handleSendCommand}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'files' && (
                    <FileManagerView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'properties' && (
                    <PropertiesView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'plugins' && (
                    <PluginsView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'optimization' && (
                    <OptimizationView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                </>
              ))}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
