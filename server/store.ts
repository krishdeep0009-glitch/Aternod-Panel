import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { PlatformSettings, ServerRecord, UserPublic, UserRole } from '../shared/types.ts';
import { hashPassword } from './security.ts';

export interface StoredUser {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  registeredIp: string;
  mustChangePassword?: boolean;
  createdAt: string;
}

export interface StoredNode {
  id: string;
  name: string;
  location: string;
  fqdn?: string;
  daemonPort?: number;
  isBuiltin?: boolean;
  totalCpuCores?: number;
  totalRamMb?: number;
  totalDiskMb?: number;
  createdAt: string;
}

export interface DatabaseState {
  users: StoredUser[];
  nodes: StoredNode[];
  servers: ServerRecord[];
  settings: PlatformSettings;
  nextPort: number;
}

export const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const SERVERS_ROOT = path.join(DATA_ROOT, 'servers');
const DB_FILE = path.join(DATA_ROOT, 'aethernode.json');

const DEFAULT_SETTINGS: PlatformSettings = {
  panelName: 'AetherNode',
  panelLogo: '',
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

const DEFAULT_STATE: DatabaseState = {
  users: [],
  nodes: [
    {
      id: 'local-node',
      name: 'local node',
      location: 'Core System Node',
      fqdn: os.hostname(),
      daemonPort: 8080,
      isBuiltin: true,
      createdAt: new Date().toISOString(),
    },
  ],
  servers: [],
  settings: { ...DEFAULT_SETTINGS },
  nextPort: 25565,
};

class Store {
  private state: DatabaseState;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor() {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    fs.mkdirSync(SERVERS_ROOT, { recursive: true });
    this.state = this.loadFromDisk();
    this.ensureLocalNode();
    this.ensureDefaultAdmin();
  }

  private loadFromDisk(): DatabaseState {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_STATE, null, 2), 'utf8');
      return structuredClone(DEFAULT_STATE);
    }
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseState>;
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes : structuredClone(DEFAULT_STATE.nodes),
        servers: Array.isArray(parsed.servers) ? parsed.servers : [],
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        nextPort: typeof parsed.nextPort === 'number' ? parsed.nextPort : 25565,
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  private ensureLocalNode(): void {
    const exists = this.state.nodes.some((n) => n.id === 'local-node');
    if (!exists) {
      this.state.nodes.unshift({
        id: 'local-node',
        name: this.state.settings.nodeName || 'local node',
        location: `${os.hostname()} · Local Host`,
        createdAt: new Date().toISOString(),
      });
      this.persist();
    }
    let changed = false;
    for (const srv of this.state.servers) {
      if (srv.status === 'online' || srv.status === 'starting') {
        srv.status = 'offline';
        srv.onlinePlayers = 0;
        srv.playerNames = [];
        srv.startedAt = null;
        changed = true;
      }
      if (srv.hibernatedAt === undefined) {
        srv.hibernatedAt =
          srv.status === 'hibernating'
            ? srv.lastPlayerActivityAt || srv.createdAt || new Date().toISOString()
            : null;
        changed = true;
      }
      if (srv.playit && typeof srv.playit.customIp !== 'string') {
        const isLegacyStub = Boolean(srv.playit.publicAddress?.endsWith('.gl.joinmc.link'));
        srv.playit = {
          enabled: isLegacyStub ? false : Boolean(srv.playit.enabled),
          status: isLegacyStub ? 'disconnected' : srv.playit.status || 'disconnected',
          tunnelId: isLegacyStub ? '' : srv.playit.tunnelId || '',
          claimCode: isLegacyStub ? '' : srv.playit.claimCode || '',
          claimUrl: isLegacyStub ? '' : srv.playit.claimUrl || '',
          customIp: isLegacyStub ? '' : srv.playit.publicAddress || '',
          publicAddress: isLegacyStub ? '' : srv.playit.publicAddress || '',
          localTarget: srv.playit.localTarget || `127.0.0.1:${srv.port}`,
          protocol: srv.playit.protocol || 'tcp+udp',
          lastUpdatedAt: srv.playit.lastUpdatedAt || new Date().toISOString(),
        };
        changed = true;
      }
    }
    if (changed) {
      this.persist();
    }
  }

  private ensureDefaultAdmin(): void {
    const hasAdmin = this.state.users.some((u) => u.role === 'admin');
    if (!hasAdmin) {
      const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
      const initialPass = process.env.ADMIN_INITIAL_PASSWORD || 'admin';
      const adminUser: StoredUser = {
        id: crypto.randomUUID(),
        username: adminUsername,
        email: `${adminUsername}@local.node`,
        passwordHash: hashPassword(initialPass),
        role: 'admin',
        registeredIp: '127.0.0.1',
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
      };
      this.state.users.unshift(adminUser);
      this.persist();
    }
  }

  private persist(): void {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writeQueue = this.writeQueue
      .then(async () => {
        const tmpFile = `${DB_FILE}.tmp`;
        await fs.promises.writeFile(tmpFile, snapshot, 'utf8');
        await fs.promises.rename(tmpFile, DB_FILE);
      })
      .catch((err) => {
        console.error('Failed to persist store:', err);
      });
  }

  public getSettings(): PlatformSettings {
    return this.state.settings;
  }

  public updateSettings(patch: Partial<PlatformSettings>): PlatformSettings {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
    };
    if (patch.nodeName && this.state.nodes[0]) {
      this.state.nodes[0].name = patch.nodeName;
    }
    this.persist();
    return this.state.settings;
  }

  public resetPanel(mode: 'servers' | 'everything', keepUserId?: string): void {
    this.state.servers = [];
    this.state.nextPort = 25565;
    if (mode === 'everything') {
      this.state.users = keepUserId
        ? this.state.users.filter((u) => u.id === keepUserId || u.role === 'admin')
        : this.state.users.filter((u) => u.role === 'admin');
      this.state.settings = { ...DEFAULT_SETTINGS };
      if (this.state.nodes[0]) {
        this.state.nodes[0].name = DEFAULT_SETTINGS.nodeName;
      }
      this.ensureDefaultAdmin();
    }
    this.persist();
  }

  public getUsers(): StoredUser[] {
    return this.state.users;
  }

  public toPublicUser(user: StoredUser): UserPublic {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      registeredIp: user.registeredIp,
      mustChangePassword: Boolean(user.mustChangePassword),
      createdAt: user.createdAt,
    };
  }

  public findUserByEmailOrUsername(identifier: string): StoredUser | undefined {
    const norm = identifier.trim().toLowerCase();
    return this.state.users.find(
      (u) => u.email.toLowerCase() === norm || u.username.toLowerCase() === norm
    );
  }

  public findUserById(id: string): StoredUser | undefined {
    return this.state.users.find((u) => u.id === id);
  }

  public findUserByIp(ip: string): StoredUser | undefined {
    // Only count non-admin registrations for IP collision so local admin never blocks a local tester
    return this.state.users.find((u) => u.role !== 'admin' && u.registeredIp === ip);
  }

  public addUser(user: StoredUser): void {
    this.state.users.push(user);
    this.persist();
  }

  public updateUser(id: string, patch: Partial<StoredUser>): StoredUser | undefined {
    const user = this.state.users.find((u) => u.id === id);
    if (!user) return undefined;
    Object.assign(user, patch);
    if (patch.username) {
      for (const srv of this.state.servers) {
        if (srv.ownerId === id) {
          srv.ownerUsername = patch.username;
        }
      }
    }
    this.persist();
    return user;
  }

  public deleteUser(id: string): boolean {
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return false;
    this.state.users.splice(idx, 1);
    this.persist();
    return true;
  }

  public getLocalNode(): StoredNode {
    return this.state.nodes[0];
  }

  public getNodes(): StoredNode[] {
    return this.state.nodes;
  }

  public addNode(node: StoredNode): StoredNode {
    this.state.nodes.push(node);
    this.persist();
    return node;
  }

  public deleteNode(id: string): boolean {
    if (id === 'local-node') return false;
    const idx = this.state.nodes.findIndex((n) => n.id === id);
    if (idx === -1) return false;
    this.state.nodes.splice(idx, 1);
    this.persist();
    return true;
  }

  public getServers(): ServerRecord[] {
    return this.state.servers;
  }

  public getServersByOwner(ownerId: string): ServerRecord[] {
    return this.state.servers.filter((s) => s.ownerId === ownerId);
  }

  public getServerById(id: string): ServerRecord | undefined {
    return this.state.servers.find((s) => s.id === id);
  }

  public allocatePort(): number {
    const port = this.state.nextPort;
    this.state.nextPort += 1;
    this.persist();
    return port;
  }

  public addServer(server: ServerRecord): void {
    this.state.servers.push(server);
    this.persist();
  }

  public updateServer(id: string, patch: Partial<ServerRecord>): ServerRecord | undefined {
    const srv = this.state.servers.find((s) => s.id === id);
    if (!srv) return undefined;
    Object.assign(srv, patch);
    this.persist();
    return srv;
  }

  public deleteServer(id: string): boolean {
    const idx = this.state.servers.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    this.state.servers.splice(idx, 1);
    this.persist();
    return true;
  }
}

export const store = new Store();
