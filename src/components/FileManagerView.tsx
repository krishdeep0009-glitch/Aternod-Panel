import React, { useEffect, useRef, useState } from 'react';
import {
  Folder,
  FileText,
  FileCode2,
  Package,
  Upload,
  Plus,
  FolderPlus,
  Trash2,
  Save,
  ArrowLeft,
  Pencil,
  X,
  Search,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { FileEntry, ServerWithMetrics } from '../../shared/types.ts';

interface FileManagerViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileIcon(entry: FileEntry) {
  if (entry.isDirectory) return <Folder className="w-4 h-4 text-amber-400 shrink-0" />;
  if (entry.extension === '.jar' || entry.extension === '.disabled') {
    return <Package className="w-4 h-4 text-cyan-400 shrink-0" />;
  }
  if (['.yml', '.yaml', '.json', '.toml', '.properties', '.sh'].includes(entry.extension)) {
    return <FileCode2 className="w-4 h-4 text-blue-400 shrink-0" />;
  }
  return <FileText className="w-4 h-4 text-slate-400 shrink-0" />;
}

export function FileManagerView({ server, onServerUpdate, onNotify }: FileManagerViewProps) {
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [editingFile, setEditingFile] = useState<{ path: string; content: string; original: string } | null>(null);
  const [savingFile, setSavingFile] = useState(false);

  const [creatingMode, setCreatingMode] = useState<'file' | 'folder' | null>(null);
  const [newName, setNewName] = useState('');
  const [renamingPath, setRenamingPath] = useState<{ oldPath: string; name: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  async function loadDirectory(dirPath: string = currentPath) {
    setLoading(true);
    try {
      const res = await api.listFiles(server.id, dirPath);
      setEntries(res.entries);
      setCurrentPath(res.path);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDirectory('');
    setEditingFile(null);
  }, [server.id]);

  async function openEntry(entry: FileEntry) {
    if (entry.isDirectory) {
      await loadDirectory(entry.path);
      return;
    }
    try {
      const res = await api.readFile(server.id, entry.path);
      setEditingFile({ path: res.path, content: res.content, original: res.content });
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleSaveEditor() {
    if (!editingFile) return;
    setSavingFile(true);
    try {
      const res = await api.writeFile(server.id, editingFile.path, editingFile.content);
      onServerUpdate(res.server);
      setEditingFile({ ...editingFile, original: editingFile.content });
      onNotify(`Saved ${editingFile.path}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingFile(false);
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = newName.trim().replace(/^\/+/, '');
    if (!clean) return;
    const relPath = currentPath ? `${currentPath}/${clean}` : clean;
    try {
      if (creatingMode === 'folder') {
        await api.mkdir(server.id, relPath);
        onNotify(`Created folder ${clean}`);
      } else {
        const res = await api.writeFile(server.id, relPath, '');
        onServerUpdate(res.server);
        setEditingFile({ path: relPath, content: '', original: '' });
        onNotify(`Created file ${clean}`);
      }
      setCreatingMode(null);
      setNewName('');
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!renamingPath) return;
    const parent = renamingPath.oldPath.includes('/')
      ? renamingPath.oldPath.slice(0, renamingPath.oldPath.lastIndexOf('/'))
      : '';
    const nextRel = parent ? `${parent}/${renamingPath.name.trim()}` : renamingPath.name.trim();
    try {
      await api.renameFile(server.id, renamingPath.oldPath, nextRel);
      setRenamingPath(null);
      onNotify('Renamed entry');
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDelete(entry: FileEntry) {
    try {
      const res = await api.deleteFile(server.id, entry.path);
      onServerUpdate(res.server);
      if (editingFile?.path === entry.path) setEditingFile(null);
      onNotify(`Deleted ${entry.name}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function uploadFileList(files: FileList | File[]) {
    if (files.length === 0) return;
    try {
      const res = await api.uploadFiles(server.id, currentPath, files);
      onServerUpdate(res.server);
      onNotify(`Uploaded ${res.uploaded.join(', ')}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleUploadChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) {
      await uploadFileList(e.target.files);
      e.target.value = '';
    }
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await uploadFileList(e.dataTransfer.files);
    }
  }

  const breadcrumbs = currentPath ? currentPath.split('/') : [];

  if (editingFile) {
    const isDirty = editingFile.content !== editingFile.original;
    const lineCount = editingFile.content.split('\n').length;

    return (
      <div className="obsidian-panel rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4 bg-[#0D131F]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEditingFile(null)}
              className="p-1.5 rounded-lg bg-[#070A10] hover:bg-slate-800 border border-slate-800 text-slate-300"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <span className="font-mono text-sm text-slate-100">/{editingFile.path}</span>
            {isDirty && <span className="text-xs text-amber-400">Unsaved changes</span>}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-slate-500 mr-2 hidden sm:inline">
              {lineCount} lines · Ctrl+S to save
            </span>
            <button
              type="button"
              onClick={() => setEditingFile(null)}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="button"
              disabled={savingFile}
              onClick={handleSaveEditor}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingFile ? 'Saving...' : 'Save File'}</span>
            </button>
          </div>
        </div>
        <div className="flex bg-[#06090F] h-[520px] overflow-hidden">
          <div
            aria-hidden="true"
            className="w-12 py-4 pr-3 text-right font-mono text-xs leading-relaxed text-slate-600 select-none border-r border-slate-800/70 bg-[#080C14] overflow-hidden"
          >
            {Array.from({ length: Math.max(1, lineCount) }, (_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
          <textarea
            value={editingFile.content}
            onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                handleSaveEditor();
              }
            }}
            spellCheck={false}
            className="flex-1 h-full p-4 bg-transparent text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-none overflow-auto"
          />
        </div>
      </div>
    );
  }

  const filteredEntries = entries.filter((entry) =>
    filterText.trim()
      ? entry.name.toLowerCase().includes(filterText.trim().toLowerCase())
      : true
  );

  return (
    <div
      className="space-y-4"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Toolbar */}
      <div className="obsidian-panel rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
          <button
            type="button"
            onClick={() => loadDirectory('')}
            className="text-blue-400 hover:text-blue-300 font-medium"
          >
            /home/container
          </button>
          {breadcrumbs.map((part, idx) => {
            const target = breadcrumbs.slice(0, idx + 1).join('/');
            return (
              <React.Fragment key={target}>
                <span className="text-slate-600">/</span>
                <button
                  type="button"
                  onClick={() => loadDirectory(target)}
                  className="text-slate-200 hover:text-blue-300"
                >
                  {part}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Search files..."
              className="pl-8 pr-2.5 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs text-slate-200 placeholder:text-slate-600 w-36 focus:outline-none focus:border-blue-500"
            />
          </div>

          <span className="text-xs font-mono text-slate-400 mx-1 tabular-nums">
            {server.metrics.diskUsedMb.toFixed(1)} / {server.diskLimitMb} MB
          </span>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleUploadChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-lg bg-[#070A10] hover:bg-[#131B2B] border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-blue-400" />
            <span>Upload</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingMode('file');
              setNewName('');
            }}
            className="px-3 py-1.5 rounded-lg bg-[#070A10] hover:bg-[#131B2B] border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-400" />
            <span>New File</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingMode('folder');
              setNewName('');
            }}
            className="px-3 py-1.5 rounded-lg bg-[#070A10] hover:bg-[#131B2B] border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
            <span>New Folder</span>
          </button>
        </div>
      </div>

      {creatingMode && (
        <form
          onSubmit={handleCreateSubmit}
          className="obsidian-panel border-blue-500/40 rounded-xl p-3 flex items-center gap-3"
        >
          <input
            type="text"
            autoFocus
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={creatingMode === 'folder' ? 'folder-name' : 'config.yml'}
            className="flex-1 px-3 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Create {creatingMode === 'folder' ? 'Folder' : 'File'}
          </button>
          <button
            type="button"
            onClick={() => setCreatingMode(null)}
            className="p-1.5 text-slate-400 hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {renamingPath && (
        <form
          onSubmit={handleRenameSubmit}
          className="obsidian-panel border-amber-500/40 rounded-xl p-3 flex items-center gap-3"
        >
          <span className="text-xs text-slate-400">Rename to:</span>
          <input
            type="text"
            autoFocus
            required
            value={renamingPath.name}
            onChange={(e) => setRenamingPath({ ...renamingPath, name: e.target.value })}
            className="flex-1 px-3 py-1.5 rounded-lg bg-[#070A10] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => setRenamingPath(null)}
            className="p-1.5 text-slate-400 hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* Directory Table */}
      <div
        className={`obsidian-panel rounded-xl overflow-hidden transition-colors ${
          isDragging ? 'border-blue-500 bg-blue-950/15' : ''
        }`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800/90 text-xs text-slate-400 bg-[#0A0F1A]">
              <th className="py-2.5 px-4 font-medium">Name</th>
              <th className="py-2.5 px-4 font-medium text-right">Size</th>
              <th className="py-2.5 px-4 font-medium text-right">Modified</th>
              <th className="py-2.5 px-4 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-xs">
            {currentPath && (
              <tr
                onClick={() => {
                  const parent = currentPath.includes('/')
                    ? currentPath.slice(0, currentPath.lastIndexOf('/'))
                    : '';
                  loadDirectory(parent);
                }}
                className="hover:bg-[#131B2B] cursor-pointer transition-colors"
              >
                <td className="py-2.5 px-4 font-mono text-blue-400 flex items-center gap-2.5">
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>..</span>
                </td>
                <td className="py-2.5 px-4 text-right text-slate-500">—</td>
                <td className="py-2.5 px-4 text-right text-slate-500">—</td>
                <td className="py-2.5 px-4 text-right text-slate-500">—</td>
              </tr>
            )}

            {loading ? (
              <tr>
                <td colSpan={4} className="py-8 text-center text-slate-500">
                  Loading directory...
                </td>
              </tr>
            ) : filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-8 text-center text-slate-500">
                  {entries.length === 0
                    ? 'Directory is empty. Drag and drop files here or click Upload.'
                    : 'No files match your search.'}
                </td>
              </tr>
            ) : (
              filteredEntries.map((entry) => (
                <tr key={entry.path} className="hover:bg-[#131B2B] transition-colors">
                  <td className="py-2.5 px-4">
                    <button
                      type="button"
                      onClick={() => openEntry(entry)}
                      className="flex items-center gap-2.5 font-mono text-slate-200 hover:text-blue-400 transition-colors text-left"
                    >
                      {getFileIcon(entry)}
                      <span>{entry.name}</span>
                    </button>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-400 tabular-nums">
                    {entry.isDirectory ? 'Directory' : formatBytes(entry.sizeBytes)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-500 tabular-nums">
                    {entry.modifiedAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRenamingPath({ oldPath: entry.path, name: entry.name })}
                        title="Rename"
                        className="p-1 text-slate-400 hover:text-slate-200"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(entry)}
                        title="Delete"
                        className="p-1 text-slate-400 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
