import React, { useState } from 'react';
import { Server, Cpu, HardDrive, Globe, AlertCircle, Check } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { PlatformSettings, ServerSoftware, ServerWithMetrics } from '../../shared/types.ts';

interface CreateServerWizardProps {
  settings: PlatformSettings;
  supportedVersions: string[];
  existingServerCount?: number;
  isAdmin?: boolean;
  onCreated: (server: ServerWithMetrics) => void;
  onCancel?: () => void;
}

const SOFTWARE_OPTIONS: Array<{
  id: ServerSoftware;
  title: string;
  tagline: string;
  details: string;
}> = [
  {
    id: 'Paper',
    title: 'Paper',
    tagline: 'High-performance fork (Recommended)',
    details: 'Async chunk loading, exploit fixes, full Bukkit/Spigot/Paper plugin support.',
  },
  {
    id: 'Purpur',
    title: 'Purpur',
    tagline: 'Paper fork with deep gameplay tuning',
    details: 'Adds purpur.yml configuration and full compatibility with Paper & Spigot plugins.',
  },
  {
    id: 'Spigot',
    title: 'Spigot',
    tagline: 'Classic Bukkit plugin server',
    details: 'Lightweight server runtime compatible with standard Bukkit & Spigot .jar plugins.',
  },
  {
    id: 'Forge',
    title: 'Forge',
    tagline: 'Full Minecraft modloader',
    details: 'Generates /mods and fml.toml configs for custom Forge modpacks and mods.',
  },
  {
    id: 'Fabric',
    title: 'Fabric',
    tagline: 'Lightweight modern modloader',
    details: 'Fast-booting /mods environment built for Fabric & Modrinth performance mods.',
  },
];

export function CreateServerWizard({
  settings,
  supportedVersions,
  existingServerCount = 0,
  isAdmin = false,
  onCreated,
  onCancel,
}: CreateServerWizardProps) {
  const [name, setName] = useState('');
  const [software, setSoftware] = useState<ServerSoftware>('Paper');
  const [version, setVersion] = useState(supportedVersions[0] || '1.21.4');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reachedFreeLimit = !isAdmin && existingServerCount >= 1;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.createServer({ name, software, version });
      onCreated(res.server);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto py-4 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-50">
            Deploy Minecraft Server
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Select your server software and Minecraft version. {settings.panelName} automatically generates
            starting configs, EULA, and Aikar JVM flags on <span className="text-slate-200">{settings.nodeName}</span>.
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg bg-[#12161E] hover:bg-[#19202C] border border-white/10 text-xs font-medium text-slate-300 whitespace-nowrap"
          >
            Back to Instances
          </button>
        )}
      </div>

      {reachedFreeLimit && (
        <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          Your free account already has 1 active server allocation. Delete your existing server first if you want to deploy a new one.
        </div>
      )}

      {/* Resource Allocation Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 obsidian-panel rounded-xl p-5">
        <div className="flex items-center gap-3">
          <Server className="w-4 h-4 text-blue-400 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
              {settings.defaultRamMb.toLocaleString()} MB
            </div>
            <div className="text-xs text-slate-400">Free RAM</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Cpu className="w-4 h-4 text-blue-400 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
              {settings.defaultCpuCores} vCore
            </div>
            <div className="text-xs text-slate-400">CPU Allocation</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <HardDrive className="w-4 h-4 text-blue-400 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
              {settings.defaultDiskMb.toLocaleString()} MB
            </div>
            <div className="text-xs text-slate-400">Disk Space</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Globe className="w-4 h-4 text-emerald-400 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold text-slate-100">Wake-on-Join</div>
            <div className="text-xs text-slate-400">
              {settings.hibernationHours}h Hibernate · {Math.round(settings.hibernationDeleteHours / 24)}d Auto-Delete
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-200 flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleCreate} className="obsidian-panel rounded-xl p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Server Name
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={36}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Survival SMP"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Minecraft Version
            </label>
            <select
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
            >
              {supportedVersions.map((ver) => (
                <option key={ver} value={ver}>
                  {ver}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-2.5">
            Server Software
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {SOFTWARE_OPTIONS.map((opt) => {
              const selected = software === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSoftware(opt.id)}
                  className={`text-left p-4 rounded-xl border transition-colors ${
                    selected
                      ? 'bg-[#161E2E] border-blue-500 text-slate-100'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-display font-semibold text-base">{opt.title}</span>
                    {selected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                  </div>
                  <div className="text-xs font-medium text-blue-400 mb-2">{opt.tagline}</div>
                  <p className="text-xs text-slate-400 leading-relaxed">{opt.details}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-400">
            Generates <span className="font-mono text-slate-300">server.properties</span>,{' '}
            <span className="font-mono text-slate-300">eula.txt</span>,{' '}
            <span className="font-mono text-slate-300">
              {software === 'Forge'
                ? 'fml.toml'
                : software === 'Fabric'
                  ? 'fabric-loader.properties'
                  : software === 'Purpur'
                    ? 'purpur.yml'
                    : software === 'Paper'
                      ? 'paper-global.yml'
                      : 'spigot.yml'}
            </span>
            , and <span className="font-mono text-slate-300">playit.toml</span>.
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white transition-colors whitespace-nowrap"
          >
            {loading ? 'Provisioning Workspace...' : 'Create Server on Local Node'}
          </button>
        </div>
      </form>
    </div>
  );
}
