export type UserRole = 'admin' | 'user';

export type ServerSoftware = 'Paper' | 'Purpur' | 'Spigot' | 'Forge' | 'Fabric';

export type ServerStatus = 'offline' | 'starting' | 'online' | 'hibernating';

export type JvmPreset = 'aikar' | 'zgc' | 'balanced';

export type AccentColor = 'blue' | 'emerald' | 'cyan' | 'amber' | 'rose';

export interface PlatformSettings {
  panelName: string;
  panelLogo?: string;
  tagline: string;
  accentColor: AccentColor;
  nodeName: string;
  defaultRamMb: number;
  defaultCpuCores: number;
  defaultDiskMb: number;
  hibernationHours: number;
  hibernationDeleteHours: number;
  wakeOnJoinEnabled: boolean;
  enforceIpLimit: boolean;
}

export interface UserPublic {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  registeredIp: string;
  mustChangePassword?: boolean;
  createdAt: string;
}

export interface PlayitTunnelConfig {
  enabled: boolean;
  status: 'connected' | 'unclaimed' | 'disconnected';
  tunnelId: string;
  claimCode: string;
  claimUrl: string;
  publicAddress: string;
  customIp: string;
  localTarget: string;
  protocol: 'tcp' | 'tcp+udp';
  lastUpdatedAt: string;
}

export interface ServerMetrics {
  cpuPercent: number;
  ramUsedMb: number;
  ramLimitMb: number;
  diskUsedMb: number;
  diskLimitMb: number;
  tps: number;
  uptimeSeconds: number;
  idleElapsedMs: number;
  hibernationThresholdMs: number;
  hibernationElapsedMs: number;
  hibernationDeleteThresholdMs: number;
}

export interface ServerRecord {
  id: string;
  ownerId: string;
  ownerUsername: string;
  nodeId: string;
  name: string;
  software: ServerSoftware;
  version: string;
  port: number;
  ramLimitMb: number;
  cpuCores: number;
  diskLimitMb: number;
  status: ServerStatus;
  onlinePlayers: number;
  maxPlayers: number;
  playerNames: string[];
  lastPlayerActivityAt: string;
  hibernatedAt: string | null;
  startedAt: string | null;
  jvmPreset: JvmPreset;
  autoRestartEnabled: boolean;
  playit: PlayitTunnelConfig;
  createdAt: string;
}

export interface ServerWithMetrics extends ServerRecord {
  metrics: ServerMetrics;
}

export interface ConsoleLogLine {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'SYSTEM' | 'TUNNEL';
  source: string;
  message: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
  modifiedAt: string;
  extension: string;
}

export interface PluginEntry {
  name: string;
  fileName: string;
  enabled: boolean;
  sizeBytes: number;
  modifiedAt: string;
  kind: 'plugin' | 'mod';
}

export interface BackupEntry {
  id: string;
  name: string;
  createdAt: string;
  sizeMb: number;
}

export interface NodeInfo {
  id: string;
  name: string;
  location: string;
  hostname: string;
  fqdn?: string;
  daemonPort?: number;
  isBuiltin?: boolean;
  platform: string;
  arch: string;
  javaAvailable: boolean;
  javaVersion: string | null;
  playitBinaryAvailable: boolean;
  totalCpuCores: number;
  allocatedCpuCores: number;
  cpuLoadPercent: number;
  totalRamMb: number;
  usedRamMb: number;
  allocatedRamMb: number;
  totalDiskMb: number;
  usedDiskMb: number;
  allocatedDiskMb: number;
  networkRxBytes: number;
  networkTxBytes: number;
  uptimeSeconds: number;
  status: 'online' | 'degraded';
}

export interface AdminNodeSnapshot {
  node: NodeInfo;
  nodes: NodeInfo[];
  settings: PlatformSettings;
  servers: ServerWithMetrics[];
  users: UserPublic[];
  ipLocks: Array<{ ip: string; userId: string; username: string; createdAt: string }>;
}

export interface ModrinthSearchItem {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  projectType: 'plugin' | 'mod' | string;
  categories: string[];
  loaders: string[];
  versions: string[];
}

export interface ModrinthVersionFile {
  filename: string;
  url: string;
  size: number;
  primary: boolean;
}

export interface ModrinthVersionInfo {
  id: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha' | string;
  loaders: string[];
  gameVersions: string[];
  datePublished: string;
  downloads: number;
  files: ModrinthVersionFile[];
}

export interface WSMessage {
  type:
    | 'console:history'
    | 'console:line'
    | 'server:update'
    | 'server:deleted'
    | 'node:update'
    | 'settings:update'
    | 'error';
  serverId?: string;
  payload: unknown;
}
