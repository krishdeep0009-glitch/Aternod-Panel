import type {
  AdminNodeSnapshot,
  BackupEntry,
  FileEntry,
  JvmPreset,
  ModrinthSearchItem,
  ModrinthVersionInfo,
  PlatformSettings,
  PluginEntry,
  ServerSoftware,
  ServerWithMetrics,
  UserPublic,
  UserRole,
} from '../../shared/types.ts';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface BootstrapStatus {
  ipAlreadyRegistered: boolean;
  detectedIp: string;
  enforceIpLimit: boolean;
}

export const api = {
  getPublicSettings: () => apiRequest<{ settings: PlatformSettings }>('/api/settings/public'),

  getBootstrapStatus: () => apiRequest<BootstrapStatus>('/api/auth/bootstrap-status'),

  register: (payload: { username: string; email: string; password: string }) =>
    apiRequest<{ token: string; user: UserPublic }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { identifier: string; password: string }) =>
    apiRequest<{ token: string; user: UserPublic }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => apiRequest<{ user: UserPublic }>('/api/auth/me'),

  changeCredentials: (payload: {
    currentPassword: string;
    newUsername?: string;
    newEmail?: string;
    newPassword?: string;
  }) =>
    apiRequest<{ token: string; user: UserPublic }>('/api/auth/change-credentials', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listServers: (scope?: 'all') =>
    apiRequest<{
      servers: ServerWithMetrics[];
      supportedVersions: string[];
    }>(scope === 'all' ? '/api/servers?scope=all' : '/api/servers'),

  createServer: (payload: { name: string; software: ServerSoftware; version: string }) =>
    apiRequest<{ server: ServerWithMetrics }>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteServer: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/servers/${id}`, { method: 'DELETE' }),

  powerAction: (id: string, action: 'start' | 'stop' | 'restart' | 'wake') =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/power`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  sendCommand: (id: string, command: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),

  listFiles: (id: string, path: string = '') =>
    apiRequest<{ entries: FileEntry[]; path: string }>(
      `/api/servers/${id}/files?path=${encodeURIComponent(path)}`
    ),

  readFile: (id: string, path: string) =>
    apiRequest<{ path: string; content: string; sizeBytes: number }>(
      `/api/servers/${id}/files/content?path=${encodeURIComponent(path)}`
    ),

  writeFile: (id: string, path: string, content: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(`/api/servers/${id}/files/content`, {
      method: 'PUT',
      body: JSON.stringify({ path, content }),
    }),

  mkdir: (id: string, path: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/files/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),

  renameFile: (id: string, oldPath: string, newPath: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/files/rename`, {
      method: 'POST',
      body: JSON.stringify({ oldPath, newPath }),
    }),

  deleteFile: (id: string, path: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(
      `/api/servers/${id}/files?path=${encodeURIComponent(path)}`,
      { method: 'DELETE' }
    ),

  uploadFiles: (id: string, directory: string, files: FileList | File[]) => {
    const form = new FormData();
    form.append('directory', directory);
    for (const f of Array.from(files)) {
      form.append('files', f);
    }
    return apiRequest<{ ok: boolean; uploaded: string[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/files/upload`,
      {
        method: 'POST',
        body: form,
      }
    );
  },

  getProperties: (id: string) =>
    apiRequest<{ properties: Record<string, string> }>(`/api/servers/${id}/properties`),

  saveProperties: (id: string, properties: Record<string, string>) =>
    apiRequest<{ properties: Record<string, string>; server: ServerWithMetrics }>(
      `/api/servers/${id}/properties`,
      {
        method: 'PUT',
        body: JSON.stringify({ properties }),
      }
    ),

  getPlugins: (id: string) =>
    apiRequest<{ items: PluginEntry[] }>(`/api/servers/${id}/plugins`),

  togglePlugin: (id: string, fileName: string) =>
    apiRequest<{ items: PluginEntry[] }>(`/api/servers/${id}/plugins/toggle`, {
      method: 'POST',
      body: JSON.stringify({ fileName }),
    }),

  searchModrinth: (params: {
    q?: string;
    loader?: string;
    version?: string;
    projectType?: 'plugin' | 'mod' | 'all';
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.loader && params.loader !== 'all') qs.set('loader', params.loader);
    if (params.version && params.version !== 'any') qs.set('version', params.version);
    if (params.projectType && params.projectType !== 'all') qs.set('projectType', params.projectType);
    return apiRequest<{ items: ModrinthSearchItem[] }>(`/api/modrinth/search?${qs.toString()}`);
  },

  getModrinthVersions: (projectId: string, loader?: string, version?: string) => {
    const qs = new URLSearchParams();
    if (loader && loader !== 'all') qs.set('loader', loader);
    if (version && version !== 'any') qs.set('version', version);
    const str = qs.toString();
    return apiRequest<{ versions: ModrinthVersionInfo[] }>(
      `/api/modrinth/project/${encodeURIComponent(projectId)}/versions${str ? `?${str}` : ''}`
    );
  },

  installModrinthPackage: (
    serverId: string,
    payload: {
      projectId: string;
      projectTitle?: string;
      loader?: string;
      gameVersion?: string;
      versionId?: string;
    }
  ) =>
    apiRequest<{
      ok: boolean;
      installedFile: string;
      folder: 'plugins' | 'mods';
      versionNumber: string;
      items: PluginEntry[];
      server: ServerWithMetrics;
    }>(`/api/servers/${serverId}/modrinth/install`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  applyOptimization: (
    id: string,
    payload: { jvmPreset: JvmPreset; antiLagTuning: boolean; autoRestartEnabled: boolean }
  ) =>
    apiRequest<{ flags: string; updatedFiles: string[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/optimize`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  listBackups: (id: string) =>
    apiRequest<{ backups: BackupEntry[] }>(`/api/servers/${id}/backups`),

  createBackup: (id: string, label: string) =>
    apiRequest<{ backup: BackupEntry; backups: BackupEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups`,
      {
        method: 'POST',
        body: JSON.stringify({ label }),
      }
    ),

  restoreBackup: (id: string, backupId: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups/${encodeURIComponent(backupId)}/restore`,
      { method: 'POST' }
    ),

  deleteBackup: (id: string, backupId: string) =>
    apiRequest<{ ok: boolean; backups: BackupEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups/${encodeURIComponent(backupId)}`,
      { method: 'DELETE' }
    ),

  updateTunnel: (
    id: string,
    payload: {
      enabled?: boolean;
      publicAddress?: string;
      customIp?: string;
      claimCode?: string;
      protocol?: 'tcp' | 'tcp+udp';
      tomlContent?: string;
    }
  ) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/tunnel`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Admin endpoints
  getAdminNode: () => apiRequest<AdminNodeSnapshot>('/api/admin/node'),

  adminCreateNode: (payload: {
    name: string;
    fqdn: string;
    daemonPort?: number;
    location?: string;
    totalCpuCores?: number;
    totalRamMb?: number;
    totalDiskMb?: number;
  }) =>
    apiRequest<{ snapshot: AdminNodeSnapshot }>('/api/admin/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminDeleteNode: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateAdminSettings: (payload: Partial<PlatformSettings>) =>
    apiRequest<{ settings: PlatformSettings; snapshot: AdminNodeSnapshot }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  adminResetPanel: (mode: 'servers' | 'everything') =>
    apiRequest<AdminNodeSnapshot>('/api/admin/reset-panel', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  adminServerPower: (id: string, action: 'start' | 'stop' | 'restart' | 'wake') =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/servers/${id}/power`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  adminUpdateServerQuota: (
    id: string,
    payload: { ramLimitMb?: number; cpuCores?: number; diskLimitMb?: number; name?: string }
  ) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/servers/${id}/quota`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteServer: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/servers/${id}`, {
      method: 'DELETE',
    }),

  adminCreateUser: (payload: {
    username: string;
    email: string;
    password: string;
    role: UserRole;
  }) =>
    apiRequest<AdminNodeSnapshot>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminSetUserRole: (id: string, role: UserRole) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/users/${id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  adminDeleteUser: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/users/${id}`, {
      method: 'DELETE',
    }),
};
