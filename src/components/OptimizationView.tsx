import React, { useEffect, useState } from 'react';
import { Cpu, Archive, RotateCcw, Trash2, Check } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { BackupEntry, JvmPreset, ServerWithMetrics } from '../../shared/types.ts';

interface OptimizationViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const PRESETS: Array<{ id: JvmPreset; title: string; summary: string }> = [
  {
    id: 'aikar',
    title: "Aikar's G1GC Flags (Recommended)",
    summary: 'Eliminates lag spikes on 6 GB heaps with tuned G1 NewSize & InitiatingHeapOccupancy.',
  },
  {
    id: 'zgc',
    title: 'Generational ZGC (Low Latency)',
    summary: 'Sub-millisecond GC pauses for modern Minecraft 1.20.4+ and 1.21+ servers.',
  },
  {
    id: 'balanced',
    title: 'Balanced 2-vCore Profile',
    summary: 'Conservative initial heap growth (2 GB -> 5.5 GB) for lightweight SMP servers.',
  },
];

export function OptimizationView({ server, onServerUpdate, onNotify }: OptimizationViewProps) {
  const [jvmPreset, setJvmPreset] = useState<JvmPreset>(server.jvmPreset);
  const [antiLagTuning, setAntiLagTuning] = useState(true);
  const [autoRestartEnabled, setAutoRestartEnabled] = useState(server.autoRestartEnabled);
  const [savingOpt, setSavingOpt] = useState(false);

  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [backupLabel, setBackupLabel] = useState('pre-update-snapshot');
  const [creatingBackup, setCreatingBackup] = useState(false);

  async function loadBackups() {
    try {
      const res = await api.listBackups(server.id);
      setBackups(res.backups);
    } catch {
      // Ignore
    }
  }

  useEffect(() => {
    setJvmPreset(server.jvmPreset);
    setAutoRestartEnabled(server.autoRestartEnabled);
    loadBackups();
  }, [server.id]);

  async function handleApplyOptimization() {
    setSavingOpt(true);
    try {
      const res = await api.applyOptimization(server.id, {
        jvmPreset,
        antiLagTuning,
        autoRestartEnabled,
      });
      onServerUpdate(res.server);
      onNotify(`Applied ${jvmPreset.toUpperCase()} tuning (${res.updatedFiles.join(', ')})`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingOpt(false);
    }
  }

  async function handleCreateBackup(e: React.FormEvent) {
    e.preventDefault();
    setCreatingBackup(true);
    try {
      const res = await api.createBackup(server.id, backupLabel);
      setBackups(res.backups);
      onServerUpdate(res.server);
      onNotify(`Created snapshot "${res.backup.name}" (${res.backup.sizeMb} MB)`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleRestore(backupId: string) {
    try {
      const res = await api.restoreBackup(server.id, backupId);
      onServerUpdate(res.server);
      onNotify('Restored world and configuration snapshot');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDeleteBackup(backupId: string) {
    try {
      const res = await api.deleteBackup(server.id, backupId);
      setBackups(res.backups);
      onServerUpdate(res.server);
      onNotify('Deleted snapshot');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  return (
    <div className="space-y-6">
      {/* JVM & Anti-Lag Tuning */}
      <div className="obsidian-panel rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Cpu className="w-5 h-5 text-blue-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Performance Optimization & JVM Tuning
              </h2>
              <p className="text-xs text-slate-400">
                Tailored for 6 GB RAM and 2 vCore CPU allocations on local node.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingOpt}
            onClick={handleApplyOptimization}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
          >
            {savingOpt ? 'Applying...' : 'Apply Optimization'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {PRESETS.map((p) => {
            const active = jvmPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setJvmPreset(p.id)}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  active
                    ? 'bg-[#161E2E] border-blue-500 text-slate-100'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-sm font-semibold">{p.title}</span>
                  {active && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{p.summary}</p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
          <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-200">
                Apply Anti-Lag Config Tuning
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Tunes view-distance (7), simulation-distance (5), and entity activation ranges.
              </div>
            </div>
            <input
              type="checkbox"
              checked={antiLagTuning}
              onChange={(e) => setAntiLagTuning(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 accent-blue-500"
            />
          </label>

          <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-200">
                Crash Watchdog & Auto-Restart
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Keeps 24/7 uptime active while respecting 6-hour empty-server hibernation.
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoRestartEnabled}
              onChange={(e) => setAutoRestartEnabled(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 accent-blue-500"
            />
          </label>
        </div>
      </div>

      {/* Snapshots & Backups */}
      <div className="obsidian-panel rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Archive className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                World & Config Snapshots
              </h2>
              <p className="text-xs text-slate-400">
                Stored inside your 8 GB ({server.diskLimitMb} MB) server disk allocation.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateBackup} className="flex items-center gap-2">
            <input
              type="text"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder="snapshot-name"
              className="px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={creatingBackup}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
            >
              {creatingBackup ? 'Creating...' : 'Create Snapshot'}
            </button>
          </form>
        </div>

        <div className="border border-slate-800/80 rounded-xl overflow-hidden">
          {backups.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No snapshots created yet. Create a snapshot before installing new plugins or mods.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400 bg-[#0E1420]">
                  <th className="py-2.5 px-4 font-medium">Snapshot</th>
                  <th className="py-2.5 px-4 font-medium text-right">Size</th>
                  <th className="py-2.5 px-4 font-medium text-right">Created</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {backups.map((b) => (
                  <tr key={b.id} className="hover:bg-[#161E2E] transition-colors">
                    <td className="py-2.5 px-4 font-medium text-slate-200">{b.name}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-400 tabular-nums">
                      {b.sizeMb.toFixed(2)} MB
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-500 tabular-nums">
                      {b.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRestore(b.id)}
                          className="px-2.5 py-1 rounded bg-[#0B0F17] hover:bg-slate-800 border border-slate-800 text-xs text-blue-300 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBackup(b.id)}
                          className="p-1 text-slate-400 hover:text-red-400"
                          title="Delete Snapshot"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
