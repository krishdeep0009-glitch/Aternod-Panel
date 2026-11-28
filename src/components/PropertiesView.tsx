import React, { useEffect, useState } from 'react';
import { Save, Sliders } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ServerWithMetrics } from '../../shared/types.ts';

interface PropertiesViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function PropertiesView({ server, onServerUpdate, onNotify }: PropertiesViewProps) {
  const [propsMap, setPropsMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .getProperties(server.id)
      .then((res) => setPropsMap(res.properties))
      .catch((err) => onNotify((err as Error).message, true))
      .finally(() => setLoading(false));
  }, [server.id]);

  function updateField(key: string, value: string) {
    setPropsMap((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.saveProperties(server.id, propsMap);
      setPropsMap(res.properties);
      onServerUpdate(res.server);
      onNotify('Saved server.properties to disk');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="obsidian-panel rounded-xl p-8 text-center text-sm text-slate-400">
        Loading server.properties...
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Sliders className="w-5 h-5 text-blue-400" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              server.properties Editor
            </h2>
            <p className="text-xs text-slate-400">
              Edit gameplay, network, and world settings without manually formatting config files.
            </p>
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'Saving...' : 'Save Properties'}</span>
        </button>
      </div>

      <div className="obsidian-panel rounded-xl p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Server MOTD (motd)
          </label>
          <input
            type="text"
            value={propsMap.motd ?? ''}
            onChange={(e) => updateField('motd', e.target.value)}
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Gamemode (gamemode)
          </label>
          <select
            value={propsMap.gamemode || 'survival'}
            onChange={(e) => updateField('gamemode', e.target.value)}
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          >
            <option value="survival">Survival</option>
            <option value="creative">Creative</option>
            <option value="adventure">Adventure</option>
            <option value="spectator">Spectator</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Difficulty (difficulty)
          </label>
          <select
            value={propsMap.difficulty || 'normal'}
            onChange={(e) => updateField('difficulty', e.target.value)}
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          >
            <option value="peaceful">Peaceful</option>
            <option value="easy">Easy</option>
            <option value="normal">Normal</option>
            <option value="hard">Hard</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Max Players (max-players)
          </label>
          <input
            type="number"
            min={1}
            max={200}
            value={propsMap['max-players'] || '20'}
            onChange={(e) => updateField('max-players', e.target.value)}
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Level Seed (level-seed)
          </label>
          <input
            type="text"
            value={propsMap['level-seed'] ?? ''}
            onChange={(e) => updateField('level-seed', e.target.value)}
            placeholder="Leave empty for random world seed"
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            View Distance (chunks: {propsMap['view-distance'] || '8'})
          </label>
          <input
            type="range"
            min={4}
            max={16}
            value={Number(propsMap['view-distance'] || 8)}
            onChange={(e) => updateField('view-distance', e.target.value)}
            className="w-full accent-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Simulation Distance (chunks: {propsMap['simulation-distance'] || '6'})
          </label>
          <input
            type="range"
            min={3}
            max={12}
            value={Number(propsMap['simulation-distance'] || 6)}
            onChange={(e) => updateField('simulation-distance', e.target.value)}
            className="w-full accent-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            World Name (level-name)
          </label>
          <input
            type="text"
            value={propsMap['level-name'] || 'world'}
            onChange={(e) => updateField('level-name', e.target.value)}
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Assigned Local Port (Locked)
          </label>
          <input
            type="text"
            readOnly
            value={String(server.port)}
            className="w-full px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-400 cursor-not-allowed"
          />
        </div>

        {/* Boolean toggles */}
        <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80">
          {[
            { key: 'pvp', label: 'Enable PvP' },
            { key: 'online-mode', label: 'Online Mode (Mojang Auth)' },
            { key: 'white-list', label: 'Enable Whitelist' },
            { key: 'allow-nether', label: 'Allow Nether' },
            { key: 'allow-flight', label: 'Allow Flight' },
            { key: 'enable-command-block', label: 'Command Blocks' },
            { key: 'hardcore', label: 'Hardcore Mode' },
          ].map((item) => {
            const checked = propsMap[item.key] === 'true';
            return (
              <label
                key={item.key}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#0B0F17] border border-slate-800 cursor-pointer"
              >
                <span className="text-xs text-slate-200">{item.label}</span>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => updateField(item.key, e.target.checked ? 'true' : 'false')}
                  className="rounded border-slate-700 bg-slate-900 accent-blue-500"
                />
              </label>
            );
          })}
        </div>
      </div>
    </form>
  );
}
