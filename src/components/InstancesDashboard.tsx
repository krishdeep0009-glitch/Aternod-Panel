import React, { useState } from 'react';
import {
  Server,
  Plus,
  Settings,
  ChevronRight,
  Play,
  Square,
  Search,
  Cpu,
  HardDrive,
  Activity,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AdminNodeSnapshot,
  PlatformSettings,
  ServerWithMetrics,
  UserPublic,
} from '../../shared/types.ts';

interface InstancesDashboardProps {
  mode: 'overview' | 'servers';
  settings: PlatformSettings;
  user: UserPublic;
  servers: ServerWithMetrics[];
  adminSnapshot: AdminNodeSnapshot | null;
  onSelectServer: (server: ServerWithMetrics) => void;
  onNewInstance: () => void;
  onManageNode: () => void;
  onServerUpdated: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function InstancesDashboard({
  mode,
  settings,
  user,
  servers,
  adminSnapshot,
  onSelectServer,
  onNewInstance,
  onManageNode,
  onServerUpdated,
  onNotify,
}: InstancesDashboardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'hibernating' | 'offline'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleQuickPower(
    e: React.MouseEvent,
    srv: ServerWithMetrics,
    action: 'start' | 'stop' | 'wake'
  ) {
    e.stopPropagation();
    setBusyId(srv.id);
    try {
      const res = await api.powerAction(srv.id, action);
      onServerUpdated(res.server);
      onNotify(
        action === 'stop'
          ? `Stopping "${srv.name}"`
          : action === 'wake'
            ? `Waking "${srv.name}" from hibernation`
            : `Starting "${srv.name}"`
      );
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusyId(null);
    }
  }

  const filteredServers = servers.filter((srv) => {
    if (statusFilter !== 'all' && srv.status !== statusFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        srv.name.toLowerCase().includes(q) ||
        srv.software.toLowerCase().includes(q) ||
        srv.version.toLowerCase().includes(q) ||
        srv.ownerUsername.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const onlineCount = servers.filter((s) => s.status === 'online' || s.status === 'starting').length;
  const hibernatingCount = servers.filter((s) => s.status === 'hibernating').length;
  const totalRamAllocatedMb = servers.reduce((acc, s) => acc + s.ramLimitMb, 0);
  const totalRamUsedMb = servers.reduce((acc, s) => acc + s.metrics.ramUsedMb, 0);
  const totalDiskUsedMb = servers.reduce((acc, s) => acc + s.metrics.diskUsedMb, 0);
  const totalDiskLimitMb = servers.reduce((acc, s) => acc + s.diskLimitMb, 0);
  const totalPlayers = servers.reduce((acc, s) => acc + s.onlinePlayers, 0);

  return (
    <div className="max-w-5xl mx-auto py-4 space-y-8">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono text-slate-400 tracking-wide">
            {settings.nodeName} · Infrastructure
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 mt-1">
            {mode === 'overview' ? 'Fleet Overview' : 'Instances'}
          </h1>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {user.role === 'admin' ? (
            <button
              type="button"
              onClick={onManageNode}
              className="px-4 py-2 rounded-lg bg-[#12161E]/90 hover:bg-[#19202C] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              <span>Manage</span>
            </button>
          ) : (
            servers[0] && (
              <button
                type="button"
                onClick={() => onSelectServer(servers[0])}
                className="px-4 py-2 rounded-lg bg-[#12161E]/90 hover:bg-[#19202C] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Settings className="w-3.5 h-3.5 text-slate-400" />
                <span>Manage</span>
              </button>
            )
          )}
          <button
            type="button"
            onClick={onNewInstance}
            className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Instance</span>
          </button>
        </div>
      </div>

      {/* Overview KPI Strip */}
      {mode === 'overview' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="obsidian-panel rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Active Instances</span>
              <Server className="w-3.5 h-3.5 text-teal-400" />
            </div>
            <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums mt-1.5">
              {onlineCount}{' '}
              <span className="text-xs font-normal text-slate-400">/ {servers.length} total</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
              {totalPlayers} players online · {hibernatingCount} hibernating
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Memory Usage</span>
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums mt-1.5">
              {(totalRamUsedMb / 1024).toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-400">
                / {(totalRamAllocatedMb / 1024).toFixed(0)} GB
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
              {totalRamUsedMb.toLocaleString()} MB active heap
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Disk Storage</span>
              <HardDrive className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums mt-1.5">
              {totalDiskUsedMb.toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-400">
                / {(totalDiskLimitMb / 1024).toFixed(0)} GB
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
              Confined server workspaces
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Host Node Health</span>
              <Cpu className="w-3.5 h-3.5 text-blue-400" />
            </div>
            <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums mt-1.5">
              {adminSnapshot ? `${adminSnapshot.node.cpuLoadPercent.toFixed(1)}%` : 'Online'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono truncate">
              {settings.nodeName} · {settings.hibernationHours}h hibernate /{' '}
              {Math.round(settings.hibernationDeleteHours / 24)}d auto-delete
            </div>
          </div>
        </div>
      )}

      {/* Search & Status Filter Toolbar */}
      {servers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0D1117]/90 border border-white/[0.08]">
            {(['all', 'online', 'hibernating', 'offline'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#19202B] text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search instances..."
              className="pl-9 pr-3.5 py-1.5 rounded-lg bg-[#0D1117]/90 border border-white/[0.08] text-xs text-slate-100 placeholder:text-slate-500 w-56 focus:outline-none focus:border-teal-500"
            />
          </div>
        </div>
      )}

      {/* Instances List */}
      {servers.length === 0 ? (
        <div className="obsidian-panel rounded-xl p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#161B24] border border-white/10 mx-auto flex items-center justify-center">
            <Server className="w-5 h-5 text-teal-400" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-100">
              No Minecraft Instances Provisioned
            </h2>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Deploy your free {Math.round(settings.defaultRamMb / 1024)} GB RAM,{' '}
              {settings.defaultCpuCores} vCore, {Math.round(settings.defaultDiskMb / 1024)} GB disk
              Paper, Spigot, or Forge server on {settings.nodeName}.
            </p>
          </div>
          <button
            type="button"
            onClick={onNewInstance}
            className="px-5 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-medium text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Deploy First Server</span>
          </button>
        </div>
      ) : filteredServers.length === 0 ? (
        <div className="obsidian-panel rounded-xl p-8 text-center text-xs text-slate-400">
          No instances match the current search or status filter.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredServers.map((srv) => {
            const isOnline = srv.status === 'online';
            const isStarting = srv.status === 'starting';
            const isHibernating = srv.status === 'hibernating';
            const statusColor = isOnline
              ? 'text-emerald-400'
              : isStarting || isHibernating
                ? 'text-amber-400'
                : 'text-slate-400';

            const remainingDelHours = Math.max(
              0,
              Math.ceil(
                (srv.metrics.hibernationDeleteThresholdMs - srv.metrics.hibernationElapsedMs) /
                  3600000
              )
            );

            return (
              <div
                key={srv.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectServer(srv)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectServer(srv);
                  }
                }}
                className="obsidian-panel rounded-xl p-5 hover:border-teal-500/40 transition-colors cursor-pointer space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
              >
                {/* Top Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-lg bg-[#181D26] border border-white/10 flex items-center justify-center shrink-0">
                      <Server className="w-5 h-5 text-slate-300" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <h3 className="font-display text-base font-semibold text-slate-50 truncate">
                          {srv.name}
                        </h3>
                        {user.role === 'admin' && (
                          <span className="text-xs text-slate-500 font-mono">
                            · {srv.ownerUsername}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs mt-0.5">
                        <span className={`font-medium capitalize ${statusColor}`}>
                          {isHibernating
                            ? `Hibernating · Auto-deletes in ${remainingDelHours}h`
                            : isOnline
                              ? `Online · ${srv.onlinePlayers}/${srv.maxPlayers} players`
                              : isStarting
                                ? 'Starting...'
                                : 'Offline'}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {srv.playit.enabled && srv.playit.publicAddress
                            ? srv.playit.publicAddress
                            : `${srv.playit.customIp || '127.0.0.1'}:${srv.port}`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Quick Instance Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    {isHibernating ? (
                      <button
                        type="button"
                        disabled={busyId === srv.id}
                        onClick={(e) => handleQuickPower(e, srv, 'wake')}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Wake Server</span>
                      </button>
                    ) : isOnline || isStarting ? (
                      <button
                        type="button"
                        disabled={busyId === srv.id}
                        onClick={(e) => handleQuickPower(e, srv, 'stop')}
                        className="px-3 py-1.5 rounded-lg bg-[#1A202B] hover:bg-red-950/70 border border-white/10 text-xs font-medium text-slate-200 hover:text-red-300 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Square className="w-3 h-3" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === srv.id}
                        onClick={(e) => handleQuickPower(e, srv, 'start')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        <span>Start</span>
                      </button>
                    )}

                    <span className="p-1.5 text-slate-400" aria-hidden="true">
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </div>
                </div>

                {/* Spec & Live Usage Inset Bar */}
                <div className="rounded-lg bg-[#0A0D12]/80 border border-white/[0.06] px-5 py-3.5 grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <div className="text-[11px] font-mono text-slate-500">CPU LIMIT</div>
                    <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                      {srv.cpuCores * 100}%{' '}
                      <span className="text-xs font-normal text-slate-400">
                        ({srv.metrics.cpuPercent.toFixed(1)}% active)
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-mono text-slate-500">RAM USAGE</div>
                    <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                      {(srv.metrics.ramUsedMb / 1024).toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-400">
                        / {(srv.ramLimitMb / 1024).toFixed(0)} GB
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-mono text-slate-500">DISK LIMIT</div>
                    <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                      {(srv.diskLimitMb / 1024).toFixed(0)} GB{' '}
                      <span className="text-xs font-normal text-slate-400">
                        ({srv.metrics.diskUsedMb.toFixed(1)} MB)
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-mono text-slate-500">VERSION</div>
                    <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                      {srv.software} {srv.version}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
