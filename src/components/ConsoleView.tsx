import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  RotateCw,
  Copy,
  Check,
  Terminal,
  Send,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { Sparkline } from './Sparkline.tsx';
import type { ConsoleLogLine, ServerWithMetrics } from '../../shared/types.ts';

interface ConsoleViewProps {
  server: ServerWithMetrics;
  logs: ConsoleLogLine[];
  wsConnected: boolean;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onSendCommand: (cmd: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ConsoleView({
  server,
  logs,
  wsConnected,
  onServerUpdate,
  onSendCommand,
  onNotify,
}: ConsoleViewProps) {
  const [command, setCommand] = useState('');
  const [busyPower, setBusyPower] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logFilter, setLogFilter] = useState<'ALL' | 'INFO' | 'SYSTEM' | 'TUNNEL' | 'ALERTS'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [clearedBeforeId, setClearedBeforeId] = useState<string | null>(null);

  const [cpuHistory, setCpuHistory] = useState<number[]>([server.metrics.cpuPercent]);
  const [ramHistory, setRamHistory] = useState<number[]>([server.metrics.ramUsedMb]);

  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCpuHistory((prev) => [...prev.slice(-23), server.metrics.cpuPercent]);
    setRamHistory((prev) => [...prev.slice(-23), server.metrics.ramUsedMb]);
  }, [server.metrics.cpuPercent, server.metrics.ramUsedMb, server.status]);

  useEffect(() => {
    if (autoScroll && logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'auto' });
    }
  }, [logs.length, autoScroll]);

  async function handlePower(action: 'start' | 'stop' | 'restart' | 'wake') {
    setBusyPower(true);
    try {
      const res = await api.powerAction(server.id, action);
      onServerUpdate(res.server);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusyPower(false);
    }
  }

  function handleCopyAddress() {
    const addr =
      server.playit.enabled && server.playit.publicAddress
        ? server.playit.publicAddress
        : `${server.playit.customIp || '127.0.0.1'}:${server.port}`;
    navigator.clipboard.writeText(addr).then(() => {
      setCopiedIp(true);
      setTimeout(() => setCopiedIp(false), 1800);
    });
  }

  function submitCommand(e: React.FormEvent) {
    e.preventDefault();
    if (!command.trim()) return;
    onSendCommand(command.trim());
    setCommand('');
  }

  const remainingHibernateSeconds = Math.max(
    0,
    Math.floor((server.metrics.hibernationThresholdMs - server.metrics.idleElapsedMs) / 1000)
  );
  const remainingDeleteSeconds = Math.max(
    0,
    Math.floor(
      (server.metrics.hibernationDeleteThresholdMs - server.metrics.hibernationElapsedMs) / 1000
    )
  );

  const statusTextColor =
    server.status === 'online'
      ? 'text-emerald-400'
      : server.status === 'hibernating' || server.status === 'starting'
        ? 'text-amber-400'
        : 'text-slate-400';

  const startIdx = clearedBeforeId
    ? Math.max(0, logs.findIndex((l) => l.id === clearedBeforeId) + 1)
    : 0;
  const visibleLogs = logs.slice(startIdx).filter((line) => {
    if (logFilter === 'INFO' && line.level !== 'INFO') return false;
    if (logFilter === 'SYSTEM' && line.level !== 'SYSTEM') return false;
    if (logFilter === 'TUNNEL' && line.level !== 'TUNNEL') return false;
    if (logFilter === 'ALERTS' && line.level !== 'WARN' && line.level !== 'ERROR') return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        line.message.toLowerCase().includes(q) ||
        line.source.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const displayEndpoint =
    server.playit.enabled && server.playit.publicAddress
      ? server.playit.publicAddress
      : `${server.playit.customIp || '127.0.0.1'}:${server.port}`;

  return (
    <div className="space-y-5">
      {/* Power & Endpoint Header */}
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-lg font-semibold text-slate-50">{server.name}</h2>
            <span className={`text-xs font-medium capitalize ${statusTextColor}`}>
              {server.status === 'hibernating' ? 'Hibernating (Idle)' : server.status}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>{server.software} {server.version}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-cyan-300 tabular-nums">{displayEndpoint}</span>
            <button
              type="button"
              onClick={handleCopyAddress}
              className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 transition-colors"
            >
              {copiedIp ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedIp ? 'Copied' : 'Copy IP'}</span>
            </button>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-400 tabular-nums">
              Uptime {formatDuration(server.metrics.uptimeSeconds)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {server.status === 'hibernating' ? (
            <button
              type="button"
              disabled={busyPower}
              onClick={() => handlePower('wake')}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Wake Server</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busyPower || server.status === 'online' || server.status === 'starting'}
              onClick={() => handlePower('start')}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start</span>
            </button>
          )}
          <button
            type="button"
            disabled={busyPower || server.status === 'offline' || server.status === 'hibernating'}
            onClick={() => handlePower('restart')}
            className="px-4 py-2 rounded-lg bg-[#131B2B] hover:bg-slate-800 disabled:opacity-40 border border-slate-700/80 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>Restart</span>
          </button>
          <button
            type="button"
            disabled={busyPower || server.status === 'offline' || server.status === 'hibernating'}
            onClick={() => handlePower('stop')}
            className="px-4 py-2 rounded-lg bg-red-600/90 hover:bg-red-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop</span>
          </button>
        </div>
      </div>

      {/* 4-Column Resource & Rolling Sparkline Telemetry */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="obsidian-panel rounded-xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-slate-400">CPU ({server.cpuCores} vCore)</span>
            <span className="font-mono text-lg font-semibold text-slate-50 tabular-nums">
              {server.metrics.cpuPercent.toFixed(1)}%
            </span>
          </div>
          <Sparkline data={cpuHistory} max={100} stroke="#3B82F6" fill="rgba(59,130,246,0.18)" />
        </div>

        <div className="obsidian-panel rounded-xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-slate-400">
              Memory ({Math.round(server.ramLimitMb / 1024)} GB)
            </span>
            <span className="font-mono text-lg font-semibold text-slate-50 tabular-nums">
              {server.metrics.ramUsedMb} <span className="text-xs text-slate-400 font-normal">MB</span>
            </span>
          </div>
          <Sparkline
            data={ramHistory}
            max={server.ramLimitMb}
            stroke="#10B981"
            fill="rgba(16,185,129,0.18)"
          />
        </div>

        <div className="obsidian-panel rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-400">Disk Workspace</div>
            <div className="font-mono text-xl font-semibold text-slate-50 tabular-nums mt-1">
              {server.metrics.diskUsedMb.toFixed(1)}{' '}
              <span className="text-xs text-slate-400 font-normal">/ {server.diskLimitMb} MB</span>
            </div>
          </div>
          <div className="w-full h-1.5 bg-[#070A10] rounded-full overflow-hidden mt-3">
            <div
              className="h-full bg-slate-400 transition-all duration-300"
              style={{
                width: `${Math.min(100, (server.metrics.diskUsedMb / server.diskLimitMb) * 100)}%`,
              }}
            />
          </div>
        </div>

        <div className="obsidian-panel rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-400">
              {server.status === 'hibernating'
                ? 'Hibernation Auto-Delete'
                : '24/7 Uptime & Hibernation'}
            </div>
            <div className="font-mono text-xl font-semibold text-slate-50 tabular-nums mt-1">
              {server.status === 'hibernating'
                ? formatDuration(remainingDeleteSeconds)
                : server.status !== 'online'
                  ? 'Offline'
                  : server.onlinePlayers > 0
                    ? `${server.onlinePlayers} Online`
                    : formatDuration(remainingHibernateSeconds)}
            </div>
          </div>
          <div className="text-xs text-slate-400 mt-2 font-mono tabular-nums truncate">
            {server.status === 'hibernating'
              ? `Deletes in ${Math.round(server.metrics.hibernationDeleteThresholdMs / 3600000)}h · Auto-wakes on MC connect`
              : server.status === 'online'
                ? server.onlinePlayers > 0
                  ? `${server.playerNames.join(', ')} · Timer paused`
                  : `TPS ${server.metrics.tps.toFixed(2)} · 0 players -> hibernate`
                : 'Press Start to boot'}
          </div>
        </div>
      </div>

      {/* Real-Time Console Log Terminal */}
      <div className="bg-[#06090F] border border-slate-800/90 rounded-xl overflow-hidden flex flex-col shadow-lg shadow-black/30">
        <div className="px-4 py-2.5 bg-[#0D131F] border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
            <Terminal className="w-4 h-4 text-blue-400" />
            <span>Live Server Console</span>
            <span className="text-slate-600">·</span>
            <span className={wsConnected ? 'text-emerald-400' : 'text-amber-400'}>
              {wsConnected ? 'WebSocket Connected' : 'Reconnecting...'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 p-0.5 bg-[#070A10] border border-slate-800 rounded-lg">
              {(['ALL', 'INFO', 'SYSTEM', 'TUNNEL', 'ALERTS'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLogFilter(lvl)}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                    logFilter === lvl
                      ? 'bg-[#131B2B] text-slate-100'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {lvl === 'ALL' ? 'All' : lvl === 'ALERTS' ? 'Warn/Err' : lvl[0] + lvl.slice(1).toLowerCase()}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter logs..."
                className="pl-8 pr-2.5 py-1 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-200 placeholder:text-slate-600 w-36 focus:outline-none focus:border-blue-500"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                if (logs.length > 0) setClearedBeforeId(logs[logs.length - 1].id);
              }}
              title="Clear console view"
              className="p-1.5 rounded-lg bg-[#070A10] hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-200"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer select-none pl-1">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 accent-blue-500"
              />
              <span>Follow</span>
            </label>
          </div>
        </div>

        <div className="h-[390px] overflow-y-auto p-4 font-mono text-xs leading-relaxed space-y-1">
          {visibleLogs.length === 0 ? (
            <div className="text-slate-500 py-12 text-center">
              {logs.length === 0
                ? `Console stream ready. Click Start to boot ${server.software} ${server.version}.`
                : 'No log lines match the current filter.'}
            </div>
          ) : (
            visibleLogs.map((line) => {
              const levelClass =
                line.level === 'ERROR'
                  ? 'text-red-400'
                  : line.level === 'WARN'
                    ? 'text-amber-400'
                    : line.level === 'TUNNEL'
                      ? 'text-cyan-400'
                      : line.level === 'SYSTEM'
                        ? 'text-blue-400'
                        : 'text-emerald-400';

              return (
                <div key={line.id} className="flex items-start gap-2 break-all hover:bg-white/[0.02] px-1 rounded">
                  <span className="text-slate-600 shrink-0 tabular-nums">[{line.timestamp}]</span>
                  <span className={`${levelClass} shrink-0`}>[{line.source}/{line.level}]</span>
                  <span className="text-slate-200">{line.message}</span>
                </div>
              );
            })
          )}
          <div ref={logEndRef} />
        </div>

        <form
          onSubmit={submitCommand}
          className="border-t border-slate-800/90 bg-[#0D131F] p-2.5 flex items-center gap-2"
        >
          <span className="font-mono text-xs text-blue-400 pl-2 shrink-0">$</span>
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            disabled={server.status !== 'online' && server.status !== 'starting'}
            placeholder={
              server.status === 'online'
                ? 'Type a server command (help, list, tps, plugins, say Hello, op Steve, playit status)...'
                : 'Start server to send console commands'
            }
            className="flex-1 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none py-1.5"
          />
          <button
            type="submit"
            disabled={!command.trim() || (server.status !== 'online' && server.status !== 'starting')}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </div>

      {/* Quick Console Commands */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500 mr-1">Quick commands:</span>
        {['help', 'list', 'tps', 'plugins', 'save-all', 'playit status'].map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={server.status !== 'online'}
            onClick={() => onSendCommand(cmd)}
            className="px-2.5 py-1 rounded bg-[#0D131F] hover:bg-[#131B2B] disabled:opacity-40 border border-slate-800 font-mono text-slate-300 transition-colors"
          >
            {cmd}
          </button>
        ))}
      </div>
    </div>
  );
}
