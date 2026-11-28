import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Package,
  Power,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  ModrinthSearchItem,
  ModrinthVersionInfo,
  PluginEntry,
  ServerWithMetrics,
} from '../../shared/types.ts';

interface PluginsViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const LOADER_OPTIONS: Array<{ id: string; label: string; kind: 'plugin' | 'mod' }> = [
  { id: 'paper', label: 'Paper', kind: 'plugin' },
  { id: 'purpur', label: 'Purpur', kind: 'plugin' },
  { id: 'spigot', label: 'Spigot', kind: 'plugin' },
  { id: 'bukkit', label: 'Bukkit', kind: 'plugin' },
  { id: 'folia', label: 'Folia', kind: 'plugin' },
  { id: 'forge', label: 'Forge', kind: 'mod' },
  { id: 'fabric', label: 'Fabric', kind: 'mod' },
  { id: 'neoforge', label: 'NeoForge', kind: 'mod' },
  { id: 'velocity', label: 'Velocity', kind: 'plugin' },
  { id: 'waterfall', label: 'Waterfall', kind: 'plugin' },
];

function formatDownloads(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

export function PluginsView({ server, onServerUpdate, onNotify }: PluginsViewProps) {
  const [viewMode, setViewMode] = useState<'modrinth' | 'installed'>('modrinth');
  const [items, setItems] = useState<PluginEntry[]>([]);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const uploadRef = useRef<HTMLInputElement>(null);

  const isModServer = server.software === 'Forge' || server.software === 'Fabric';
  const folder = isModServer ? 'mods' : 'plugins';
  const label = isModServer ? 'Mods' : 'Plugins';

  // Modrinth search state
  const [query, setQuery] = useState('');
  const [loaderFilter, setLoaderFilter] = useState<string>(server.software.toLowerCase());
  const [versionFilter, setVersionFilter] = useState<string>(server.version);
  const [searchResults, setSearchResults] = useState<ModrinthSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [quickInstallingId, setQuickInstallingId] = useState<string | null>(null);

  // Install Options Modal state (Paper / Purpur / Forge / Fabric / Spigot etc.)
  const [installModalItem, setInstallModalItem] = useState<ModrinthSearchItem | null>(null);
  const [modalLoader, setModalLoader] = useState<string>(server.software.toLowerCase());
  const [modalGameVersion, setModalGameVersion] = useState<string>(server.version);
  const [modalVersions, setModalVersions] = useState<ModrinthVersionInfo[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [installingModal, setInstallingModal] = useState(false);

  async function refreshInstalled() {
    setLoadingInstalled(true);
    try {
      const res = await api.getPlugins(server.id);
      setItems(res.items);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoadingInstalled(false);
    }
  }

  async function runModrinthSearch(
    qVal: string = query,
    loaderVal: string = loaderFilter,
    verVal: string = versionFilter
  ) {
    setSearching(true);
    setSearchError(null);
    try {
      const projectType =
        loaderVal === 'forge' || loaderVal === 'fabric' || loaderVal === 'neoforge'
          ? 'mod'
          : loaderVal === 'all'
            ? 'all'
            : 'plugin';
      const res = await api.searchModrinth({
        q: qVal.trim(),
        loader: loaderVal,
        version: verVal,
        projectType,
      });
      setSearchResults(res.items);
    } catch (err) {
      setSearchError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    setLoaderFilter(server.software.toLowerCase());
    setVersionFilter(server.version);
    refreshInstalled();
    runModrinthSearch('', server.software.toLowerCase(), server.version);
  }, [server.id, server.software, server.version]);

  useEffect(() => {
    if (!installModalItem) return;
    let cancelled = false;
    setLoadingVersions(true);
    setModalVersions([]);
    setSelectedVersionId('');
    api
      .getModrinthVersions(installModalItem.projectId, modalLoader, modalGameVersion)
      .then((res) => {
        if (cancelled) return;
        setModalVersions(res.versions);
        if (res.versions.length > 0) {
          setSelectedVersionId(res.versions[0].id);
        }
      })
      .catch(() => {
        if (!cancelled) setModalVersions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingVersions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [installModalItem?.projectId, modalLoader, modalGameVersion]);

  async function handleQuickInstall(item: ModrinthSearchItem) {
    setQuickInstallingId(item.projectId);
    const preferredLoader =
      loaderFilter !== 'all'
        ? loaderFilter
        : item.loaders[0] || server.software.toLowerCase();
    try {
      const res = await api.installModrinthPackage(server.id, {
        projectId: item.projectId,
        projectTitle: item.title,
        loader: preferredLoader,
        gameVersion: versionFilter,
      });
      setItems(res.items);
      onServerUpdate(res.server);
      onNotify(`Installed ${res.installedFile} (${preferredLoader}) into /${res.folder}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setQuickInstallingId(null);
    }
  }

  function openInstallModal(item: ModrinthSearchItem) {
    const defaultLoader =
      loaderFilter !== 'all'
        ? loaderFilter
        : item.loaders[0] || server.software.toLowerCase();
    setModalLoader(defaultLoader);
    setModalGameVersion(versionFilter || server.version);
    setInstallModalItem(item);
  }

  async function handleModalInstall(e: React.FormEvent) {
    e.preventDefault();
    if (!installModalItem) return;
    setInstallingModal(true);
    try {
      const res = await api.installModrinthPackage(server.id, {
        projectId: installModalItem.projectId,
        projectTitle: installModalItem.title,
        loader: modalLoader,
        gameVersion: modalGameVersion,
        versionId: selectedVersionId || undefined,
      });
      setItems(res.items);
      onServerUpdate(res.server);
      onNotify(`Installed ${res.installedFile} (${modalLoader}) into /${res.folder}`);
      setInstallModalItem(null);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setInstallingModal(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!e.target.files || e.target.files.length === 0) return;
    try {
      const res = await api.uploadFiles(server.id, folder, e.target.files);
      onServerUpdate(res.server);
      onNotify(`Uploaded ${res.uploaded.join(', ')} into /${folder}`);
      await refreshInstalled();
      setViewMode('installed');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      e.target.value = '';
    }
  }

  async function handleToggle(fileName: string) {
    try {
      const res = await api.togglePlugin(server.id, fileName);
      setItems(res.items);
      onNotify(`Updated ${fileName}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDelete(fileName: string) {
    try {
      const res = await api.deleteFile(server.id, `${folder}/${fileName}`);
      onServerUpdate(res.server);
      onNotify(`Removed ${fileName}`);
      await refreshInstalled();
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  const installedNamesLower = new Set(items.map((i) => i.name.toLowerCase()));

  return (
    <div className="space-y-6">
      {/* Header & Mode Switcher */}
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Package className="w-5 h-5 text-emerald-400 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-50">
              {label} &amp; Modrinth 1-Click Installer
            </h2>
            <p className="text-xs text-slate-400">
              Install directly from Modrinth for Paper, Purpur, Spigot, Forge, or Fabric into{' '}
              <span className="font-mono text-slate-300">/{folder}</span>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-[#070A10] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('modrinth')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'modrinth'
                  ? 'bg-[#161E2E] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Browse Modrinth
            </button>
            <button
              type="button"
              onClick={() => setViewMode('installed')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'installed'
                  ? 'bg-[#161E2E] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Installed ({items.length})
            </button>
          </div>

          <input
            ref={uploadRef}
            type="file"
            multiple
            accept=".jar"
            onChange={handleUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-[#0D131F] hover:bg-[#161E2E] border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-blue-400" />
            <span>Upload .jar</span>
          </button>
        </div>
      </div>

      {viewMode === 'modrinth' && (
        <div className="space-y-4">
          {/* Modrinth Filter Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runModrinthSearch(query, loaderFilter, versionFilter);
            }}
            className="obsidian-panel rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
          >
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Modrinth plugins & mods (e.g. EssentialsX, LuckPerms, Lithium)..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={loaderFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setLoaderFilter(next);
                  runModrinthSearch(query, next, versionFilter);
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                <option value="all">All Platforms</option>
                {LOADER_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} ({opt.kind === 'mod' ? 'Mods' : 'Plugins'})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={versionFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setVersionFilter(next);
                  runModrinthSearch(query, loaderFilter, next);
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                <option value="any">Any MC Version</option>
                {['1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2'].map((ver) => (
                  <option key={ver} value={ver}>
                    MC {ver}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={searching}
                className="w-full py-2 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
              >
                {searching ? 'Searching...' : 'Search Modrinth'}
              </button>
            </div>
          </form>

          {searchError && (
            <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-200">
              {searchError}
            </div>
          )}

          {/* Modrinth Results Grid */}
          {searching && searchResults.length === 0 ? (
            <div className="obsidian-panel rounded-xl p-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
              <span>Querying Modrinth repository...</span>
            </div>
          ) : searchResults.length === 0 ? (
            <div className="obsidian-panel rounded-xl p-10 text-center text-xs text-slate-400">
              No Modrinth projects matched that search. Try switching platform or clearing the MC version filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {searchResults.map((item) => {
                const isQuickBusy = quickInstallingId === item.projectId;
                const likelyInstalled = installedNamesLower.has(item.slug.toLowerCase());
                const supportedLoaderLabels = item.loaders
                  .map((l) => LOADER_OPTIONS.find((o) => o.id === l)?.label || l)
                  .slice(0, 5);

                return (
                  <div
                    key={item.projectId}
                    className="obsidian-panel rounded-xl p-4 flex flex-col justify-between gap-3.5 hover:border-white/20 transition-colors"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-lg bg-[#070A10] border border-white/[0.08] flex items-center justify-center overflow-hidden shrink-0">
                        {item.iconUrl ? (
                          <img
                            src={item.iconUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Package className="w-5 h-5 text-emerald-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-sm font-semibold text-white truncate">
                            {item.title}
                          </h3>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                            {formatDownloads(item.downloads)} DL
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          by {item.author}
                          {supportedLoaderLabels.length > 0 && (
                            <>
                              {' '}
                              · <span className="text-slate-300">{supportedLoaderLabels.join(' · ')}</span>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 mt-1.5 line-clamp-2 leading-relaxed">
                          {item.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                      <span className="text-[11px] font-mono text-slate-500 capitalize">
                        {item.projectType}
                        {likelyInstalled && (
                          <span className="text-emerald-400 ml-2">· Installed</span>
                        )}
                      </span>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openInstallModal(item)}
                          className="px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-[#161E2E] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                          title="Choose Paper, Purpur, Forge, Fabric, or version before installing"
                        >
                          <SlidersHorizontal className="w-3 h-3 text-slate-400" />
                          <span>Options</span>
                        </button>
                        <button
                          type="button"
                          disabled={isQuickBusy}
                          onClick={() => handleQuickInstall(item)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          {isQuickBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Zap className="w-3.5 h-3.5" />
                          )}
                          <span>{isQuickBusy ? 'Installing...' : '1-Click Add'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {viewMode === 'installed' && (
        <div className="obsidian-panel rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/90 text-xs font-medium text-slate-300 bg-[#0A0F1A] flex items-center justify-between">
            <span>
              Installed {label} in /{folder} ({items.length})
            </span>
            <button
              type="button"
              onClick={() => setViewMode('modrinth')}
              className="text-emerald-400 hover:text-emerald-300 font-medium"
            >
              + Add from Modrinth
            </button>
          </div>
          {loadingInstalled ? (
            <div className="p-8 text-center text-xs text-slate-500">Scanning /{folder}...</div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-xs text-slate-400">
                No {label.toLowerCase()} installed in /{folder} yet.
              </p>
              <div className="flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setViewMode('modrinth')}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Browse Modrinth</span>
                </button>
                <button
                  type="button"
                  onClick={() => uploadRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-[#070A10] hover:bg-[#131B2B] border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-blue-400" />
                  <span>Upload .jar</span>
                </button>
              </div>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400 bg-[#0A0F1A]">
                  <th className="py-2.5 px-4 font-medium">Package</th>
                  <th className="py-2.5 px-4 font-medium">File</th>
                  <th className="py-2.5 px-4 font-medium">State</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {items.map((item) => (
                  <tr key={item.fileName} className="hover:bg-[#131B2B] transition-colors">
                    <td className="py-2.5 px-4 font-medium text-slate-100">{item.name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{item.fileName}</td>
                    <td className="py-2.5 px-4">
                      <span className={item.enabled ? 'text-emerald-400' : 'text-amber-400'}>
                        {item.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggle(item.fileName)}
                          className="px-2.5 py-1 rounded bg-[#070A10] hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 inline-flex items-center gap-1"
                        >
                          <Power className="w-3 h-3" />
                          <span>{item.enabled ? 'Disable' : 'Enable'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(item.fileName)}
                          className="p-1.5 text-slate-400 hover:text-red-400"
                          title="Delete"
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
      )}

      {/* Install Options Modal (Paper, Purpur, Spigot, Forge, Fabric, NeoForge, etc.) */}
      {installModalItem && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleModalInstall}
            className="w-full max-w-lg rounded-xl border border-white/[0.1] bg-[#10141B] p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-[#070A10] border border-white/[0.08] flex items-center justify-center overflow-hidden shrink-0">
                  {installModalItem.iconUrl ? (
                    <img
                      src={installModalItem.iconUrl}
                      alt={installModalItem.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Package className="w-5 h-5 text-emerald-400" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-white truncate">
                    Install {installModalItem.title}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Choose target platform (Paper, Purpur, Forge, etc.) and build version.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallModalItem(null)}
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Platform / Loader Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-300">
                Select Platform / Software
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {LOADER_OPTIONS.map((opt) => {
                  const active = modalLoader === opt.id;
                  const supported =
                    installModalItem.loaders.length === 0 ||
                    installModalItem.loaders.includes(opt.id) ||
                    (opt.id === 'purpur' && installModalItem.loaders.includes('paper')) ||
                    (opt.id === 'paper' && installModalItem.loaders.includes('spigot'));
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModalLoader(opt.id)}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                          : supported
                            ? 'bg-[#090B0E] border-white/[0.08] text-slate-200 hover:border-white/20'
                            : 'bg-[#090B0E]/60 border-white/[0.05] text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {active && <Check className="w-3 h-3 shrink-0" />}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Minecraft Version & Build Picker */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Minecraft Version
                </label>
                <select
                  value={modalGameVersion}
                  onChange={(e) => setModalGameVersion(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-white"
                >
                  <option value="any">Any Compatible</option>
                  {['1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2'].map((ver) => (
                    <option key={ver} value={ver}>
                      {ver}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Release Build
                </label>
                <select
                  value={selectedVersionId}
                  onChange={(e) => setSelectedVersionId(e.target.value)}
                  disabled={loadingVersions || modalVersions.length === 0}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/[0.08] text-xs font-mono text-white"
                >
                  {loadingVersions ? (
                    <option value="">Loading builds...</option>
                  ) : modalVersions.length === 0 ? (
                    <option value="">Auto-select best build</option>
                  ) : (
                    modalVersions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.versionNumber} ({v.loaders.join('/')})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/[0.07]">
              <button
                type="button"
                onClick={() => setInstallModalItem(null)}
                className="px-4 py-2 rounded-lg border border-white/[0.08] text-xs font-medium text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={installingModal}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {installingModal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {installingModal
                    ? 'Downloading .jar...'
                    : `Install for ${LOADER_OPTIONS.find((o) => o.id === modalLoader)?.label || modalLoader}`}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
