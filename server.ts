import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AccentColor,
  JvmPreset,
  ServerRecord,
  ServerSoftware,
  UserRole,
  WSMessage,
} from './shared/types.ts';
import {
  applyOptimizationPreset,
  calculateDirectoryBytes,
  createBackup,
  createServerDirectory,
  deleteBackup,
  deleteServerEntry,
  deleteServerWorkspace,
  getPluginOrModFolder,
  getServerRoot,
  listBackups,
  listDirectory,
  listPluginsOrMods,
  provisionServerWorkspace,
  readServerFile,
  readServerPropertiesMap,
  renameServerEntry,
  restoreBackup,
  togglePluginOrMod,
  writeDownloadedPackageBuffer,
  writeServerFile,
  writeServerPropertiesMap,
} from './server/provisioning.ts';
import { runtime } from './server/runtime.ts';
import {
  extractBearerToken,
  getClientIp,
  hashPassword,
  resolveConfinedPath,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './server/security.ts';
import { store, type StoredUser } from './server/store.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const VALID_SOFTWARES: ServerSoftware[] = ['Paper', 'Purpur', 'Spigot', 'Forge', 'Fabric'];
const VALID_VERSIONS = ['1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2'];
const VALID_ACCENTS: AccentColor[] = ['blue', 'emerald', 'cyan', 'amber', 'rose'];

interface AuthenticatedRequest extends Request {
  authUser?: StoredUser;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 128 * 1024 * 1024, // 128 MB max per upload (supports server.jar & plugins)
  },
});

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const user = store.findUserById(payload.userId);
  if (!user) {
    res.status(401).json({ error: 'User session is no longer valid' });
    return;
  }
  req.authUser = user;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required' });
    return;
  }
  next();
}

function getAuthorizedServer(req: AuthenticatedRequest, res: Response): ServerRecord | null {
  const server = store.getServerById(String(req.params.id || ''));
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return null;
  }
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  if (server.ownerId !== req.authUser.id && req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to manage this server' });
    return null;
  }
  return server;
}

async function startApplication(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '4mb' }));

  const httpServer = http.createServer(app);

  // WebSocket server on /ws for real-time console & node telemetry
  const wss = new WebSocketServer({ noServer: true });
  const clientSubscriptions = new Map<
    WebSocket,
    { userId: string; role: UserRole; serverId: string | null; adminMode: boolean }
  >();

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws') {
      return;
    }
    const token = reqUrl.searchParams.get('token');
    const payload = verifySessionToken(token);
    if (!payload) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const user = store.findUserById(payload.userId);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      clientSubscriptions.set(ws, {
        userId: user.id,
        role: user.role,
        serverId: null,
        adminMode: false,
      });
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          action?: string;
          serverId?: string;
          command?: string;
        };
        const sub = clientSubscriptions.get(ws);
        if (!sub) return;

        if (msg.action === 'subscribe:server' && msg.serverId) {
          const srv = store.getServerById(msg.serverId);
          if (!srv || (srv.ownerId !== sub.userId && sub.role !== 'admin')) {
            ws.send(JSON.stringify({ type: 'error', payload: 'Forbidden server subscription' }));
            return;
          }
          sub.serverId = srv.id;
          ws.send(
            JSON.stringify({
              type: 'console:history',
              serverId: srv.id,
              payload: runtime.getConsoleHistory(srv.id),
            })
          );
          ws.send(
            JSON.stringify({
              type: 'server:update',
              serverId: srv.id,
              payload: runtime.enrichServer(srv),
            })
          );
        } else if (msg.action === 'subscribe:admin') {
          if (sub.role !== 'admin') return;
          sub.adminMode = true;
          ws.send(JSON.stringify({ type: 'node:update', payload: runtime.getAdminSnapshot() }));
        } else if (msg.action === 'console:command' && msg.serverId && typeof msg.command === 'string') {
          const srv = store.getServerById(msg.serverId);
          if (!srv || (srv.ownerId !== sub.userId && sub.role !== 'admin')) return;
          runtime.sendCommand(srv.id, msg.command);
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      clientSubscriptions.delete(ws);
    });
  });

  runtime.subscribe((msg: WSMessage) => {
    const serialized = JSON.stringify(msg);
    for (const [ws, sub] of clientSubscriptions.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (msg.type === 'node:update') {
        if (sub.adminMode && sub.role === 'admin') {
          ws.send(serialized);
        }
      } else if (msg.type === 'settings:update') {
        ws.send(serialized);
      } else if (msg.type === 'server:deleted' && !msg.serverId) {
        ws.send(serialized);
      } else if (msg.serverId && (sub.serverId === msg.serverId || sub.adminMode)) {
        ws.send(serialized);
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Public Settings & Auth Routes
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    const settings = store.getSettings();
    res.json({ ok: true, panelName: settings.panelName, node: settings.nodeName });
  });

  app.get('/api/settings/public', (_req, res) => {
    res.json({ settings: store.getSettings() });
  });

  app.get('/api/auth/bootstrap-status', (req, res) => {
    const ip = getClientIp(req);
    const settings = store.getSettings();
    const existingForIp = settings.enforceIpLimit ? store.findUserByIp(ip) : undefined;
    res.json({
      ipAlreadyRegistered: Boolean(existingForIp),
      detectedIp: ip,
      enforceIpLimit: settings.enforceIpLimit,
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const { username, email, password } = req.body as {
      username?: string;
      email?: string;
      password?: string;
    };

    const cleanUsername = String(username || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3-24 characters (letters, numbers, underscores)' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }

    const clientIp = getClientIp(req);
    const settings = store.getSettings();
    if (settings.enforceIpLimit) {
      const ipCollision = store.findUserByIp(clientIp);
      if (ipCollision) {
        res.status(409).json({
          error: `An account already exists from this IP address (${clientIp}). Only one free server account is allowed per IP.`,
        });
        return;
      }
    }

    if (store.findUserByEmailOrUsername(cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    if (store.findUserByEmailOrUsername(cleanUsername)) {
      res.status(409).json({ error: 'This username is already taken' });
      return;
    }

    const newUser: StoredUser = {
      id: crypto.randomUUID(),
      username: cleanUsername,
      email: cleanEmail,
      passwordHash: hashPassword(cleanPassword),
      role: 'user',
      registeredIp: clientIp,
      mustChangePassword: false,
      createdAt: new Date().toISOString(),
    };

    store.addUser(newUser);
    const token = signSessionToken({ userId: newUser.id, role: newUser.role });
    res.status(201).json({
      token,
      user: store.toPublicUser(newUser),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { identifier, password } = req.body as { identifier?: string; password?: string };
    const cleanIdentifier = String(identifier || '').trim();
    const cleanPassword = String(password || '');

    if (!cleanIdentifier || !cleanPassword) {
      res.status(400).json({ error: 'Username/email and password are required' });
      return;
    }

    const user = store.findUserByEmailOrUsername(cleanIdentifier);
    if (!user || !verifyPassword(cleanPassword, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const token = signSessionToken({ userId: user.id, role: user.role });
    res.json({
      token,
      user: store.toPublicUser(user),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: store.toPublicUser(req.authUser!) });
  });

  app.post('/api/auth/change-credentials', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { currentPassword, newUsername, newEmail, newPassword } = req.body as {
      currentPassword?: string;
      newUsername?: string;
      newEmail?: string;
      newPassword?: string;
    };

    if (!currentPassword || !verifyPassword(String(currentPassword), user.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }

    const patch: Partial<StoredUser> = {};

    if (typeof newUsername === 'string' && newUsername.trim() && newUsername.trim() !== user.username) {
      const cleanU = newUsername.trim();
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanU)) {
        res.status(400).json({ error: 'Username must be 3-24 characters (letters, numbers, underscores)' });
        return;
      }
      const existing = store.findUserByEmailOrUsername(cleanU);
      if (existing && existing.id !== user.id) {
        res.status(409).json({ error: 'This username is already taken' });
        return;
      }
      patch.username = cleanU;
    }

    if (typeof newEmail === 'string' && newEmail.trim() && newEmail.trim().toLowerCase() !== user.email) {
      const cleanE = newEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanE)) {
        res.status(400).json({ error: 'Enter a valid email address' });
        return;
      }
      const existing = store.findUserByEmailOrUsername(cleanE);
      if (existing && existing.id !== user.id) {
        res.status(409).json({ error: 'This email is already in use' });
        return;
      }
      patch.email = cleanE;
    }

    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 5) {
        res.status(400).json({ error: 'New password must be at least 5 characters' });
        return;
      }
      patch.passwordHash = hashPassword(newPassword);
      patch.mustChangePassword = false;
    }

    const updated = store.updateUser(user.id, patch)!;
    const token = signSessionToken({ userId: updated.id, role: updated.role });
    res.json({ token, user: store.toPublicUser(updated) });
  });

  // ---------------------------------------------------------------------------
  // Server Lifecycle & Console Routes
  // ---------------------------------------------------------------------------
  app.get('/api/servers', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const list =
      req.query.scope === 'all' && user.role === 'admin'
        ? store.getServers().map((s) => runtime.enrichServer(s))
        : store.getServersByOwner(user.id).map((s) => runtime.enrichServer(s));

    res.json({
      servers: list,
      supportedVersions: VALID_VERSIONS,
    });
  });

  app.post('/api/servers', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const settings = store.getSettings();
    const existing = store.getServersByOwner(user.id);
    if (user.role !== 'admin' && existing.length >= 1) {
      res.status(409).json({
        error: `Each account is allocated one free ${Math.round(settings.defaultRamMb / 1024)} GB RAM / ${settings.defaultCpuCores} vCore / ${Math.round(settings.defaultDiskMb / 1024)} GB Disk server.`,
      });
      return;
    }

    const { name, software, version } = req.body as {
      name?: string;
      software?: ServerSoftware;
      version?: string;
    };

    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 36) {
      res.status(400).json({ error: 'Server name must be between 2 and 36 characters' });
      return;
    }

    const chosenSoftware: ServerSoftware = VALID_SOFTWARES.includes(software as ServerSoftware)
      ? (software as ServerSoftware)
      : 'Paper';
    const chosenVersion = VALID_VERSIONS.includes(String(version || ''))
      ? String(version)
      : '1.21.4';

    const id = `srv_${crypto.randomBytes(5).toString('hex')}`;
    const port = store.allocatePort();
    const playit = runtime.createInitialPlayitConfig(port);

    const newServer: ServerRecord = {
      id,
      ownerId: user.id,
      ownerUsername: user.username,
      nodeId: 'local-node',
      name: cleanName,
      software: chosenSoftware,
      version: chosenVersion,
      port,
      ramLimitMb: settings.defaultRamMb,
      cpuCores: settings.defaultCpuCores,
      diskLimitMb: settings.defaultDiskMb,
      status: 'offline',
      onlinePlayers: 0,
      maxPlayers: 20,
      playerNames: [],
      lastPlayerActivityAt: new Date().toISOString(),
      hibernatedAt: null,
      startedAt: null,
      jvmPreset: 'aikar',
      autoRestartEnabled: true,
      playit,
      createdAt: new Date().toISOString(),
    };

    provisionServerWorkspace(newServer);
    store.addServer(newServer);
    runtime.appendLog(
      newServer.id,
      'SYSTEM',
      settings.panelName,
      `Provisioned ${chosenSoftware} ${chosenVersion} workspace on ${settings.nodeName} (${newServer.ramLimitMb} MB RAM · ${newServer.cpuCores} vCore · ${newServer.diskLimitMb} MB Disk).`
    );

    res.status(201).json({ server: runtime.enrichServer(newServer) });
  });

  app.delete('/api/servers/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    runtime.deleteServerCompletely(server.id, 'Deleted by user');
    res.json({ deleted: true });
  });

  app.post('/api/servers/:id/power', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { action } = req.body as { action?: 'start' | 'stop' | 'restart' | 'wake' };

    try {
      let updated;
      if (action === 'start' || action === 'wake') {
        updated = runtime.startServer(server.id, action === 'wake' ? 'wake' : 'start');
      } else if (action === 'stop') {
        updated = runtime.stopServer(server.id, false);
      } else if (action === 'restart') {
        updated = runtime.restartServer(server.id);
      } else {
        res.status(400).json({ error: 'Invalid power action' });
        return;
      }
      res.json({ server: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/command', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { command } = req.body as { command?: string };
    try {
      runtime.sendCommand(server.id, String(command || ''));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------------------------------------------------------------
  // File Management Routes (Confined per-server workspace + Disk Quota)
  // ---------------------------------------------------------------------------
  app.get('/api/servers/:id/files', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    try {
      const entries = listDirectory(server.id, relPath);
      const metrics = runtime.getServerMetrics(server);
      res.json({ entries, path: relPath, metrics });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/servers/:id/files/content', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    try {
      const file = readServerFile(server.id, relPath);
      res.json({ path: relPath, ...file });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/servers/:id/files/content', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { path: relPath, content } = req.body as { path?: string; content?: string };
    if (!relPath || typeof content !== 'string') {
      res.status(400).json({ error: 'File path and content are required' });
      return;
    }
    try {
      writeServerFile(server.id, relPath, content, server.diskLimitMb);
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/mkdir', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { path: relPath } = req.body as { path?: string };
    if (!relPath) {
      res.status(400).json({ error: 'Directory path is required' });
      return;
    }
    try {
      createServerDirectory(server.id, relPath);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/rename', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { oldPath, newPath } = req.body as { oldPath?: string; newPath?: string };
    if (!oldPath || !newPath) {
      res.status(400).json({ error: 'oldPath and newPath are required' });
      return;
    }
    try {
      renameServerEntry(server.id, oldPath, newPath);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/files', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    if (!relPath) {
      res.status(400).json({ error: 'File path is required' });
      return;
    }
    try {
      deleteServerEntry(server.id, relPath);
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/servers/:id/files/upload',
    requireAuth,
    upload.array('files', 10),
    (req: AuthenticatedRequest, res) => {
      const server = getAuthorizedServer(req, res);
      if (!server) return;

      const targetDir = String(req.body?.directory || '');
      const uploadedFiles = req.files as Express.Multer.File[] | undefined;
      if (!uploadedFiles || uploadedFiles.length === 0) {
        res.status(400).json({ error: 'No files uploaded' });
        return;
      }

      try {
        const root = getServerRoot(server.id);
        const destDir = resolveConfinedPath(root, targetDir);
        fs.mkdirSync(destDir, { recursive: true });

        const currentBytes = calculateDirectoryBytes(root);
        const incomingBytes = uploadedFiles.reduce((acc, f) => acc + f.size, 0);
        const projectedMb = (currentBytes + incomingBytes) / (1024 * 1024);
        if (projectedMb > server.diskLimitMb) {
          res.status(400).json({
            error: `Upload exceeds your ${server.diskLimitMb} MB server disk quota`,
          });
          return;
        }

        const savedNames: string[] = [];
        for (const file of uploadedFiles) {
          const safeName = path.basename(file.originalname).replace(/[/\\?%*:|"<>]/g, '_');
          const destFile = resolveConfinedPath(destDir, safeName);
          fs.writeFileSync(destFile, file.buffer);
          savedNames.push(safeName);
        }

        runtime.appendLog(
          server.id,
          'SYSTEM',
          'FileManager',
          `Uploaded ${savedNames.length} file(s) to /${targetDir || ''}: ${savedNames.join(', ')}`
        );

        res.json({ ok: true, uploaded: savedNames, server: runtime.enrichServer(server) });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Guided server.properties, Plugins/Mods, Optimizations, Backups, Custom IP/Tunnel
  // ---------------------------------------------------------------------------
  app.get('/api/servers/:id/properties', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({ properties: readServerPropertiesMap(server.id) });
  });

  app.put('/api/servers/:id/properties', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { properties } = req.body as { properties?: Record<string, string> };
    if (!properties || typeof properties !== 'object') {
      res.status(400).json({ error: 'Invalid properties payload' });
      return;
    }
    try {
      const saved = writeServerPropertiesMap(server, properties);
      const maxPlayers = Math.max(1, Math.min(200, Number(saved['max-players']) || 20));
      const updated = store.updateServer(server.id, { maxPlayers })!;
      runtime.appendLog(
        server.id,
        'SYSTEM',
        'Config',
        'Updated server.properties on disk (restart server to apply world/network changes).'
      );
      res.json({ properties: saved, server: runtime.enrichServer(updated) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/servers/:id/plugins', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({
      items: listPluginsOrMods(server.id, server.software),
    });
  });

  app.post('/api/servers/:id/plugins/toggle', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { fileName } = req.body as { fileName?: string };
    try {
      const items = togglePluginOrMod(server.id, server.software, String(fileName || ''));
      res.json({ items });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------------------------------------------------------------
  // Modrinth 1-Click Plugin & Mod Marketplace Proxy
  // ---------------------------------------------------------------------------
  const MODRINTH_LOADERS = new Set([
    'paper',
    'purpur',
    'spigot',
    'bukkit',
    'folia',
    'forge',
    'fabric',
    'neoforge',
    'quilt',
    'velocity',
    'waterfall',
    'bungeecord',
  ]);

  app.get('/api/modrinth/search', requireAuth, async (req, res) => {
    const query = String(req.query.q || '').trim();
    const loader = String(req.query.loader || '').trim().toLowerCase();
    const version = String(req.query.version || '').trim();
    const projectType = String(req.query.projectType || '').trim().toLowerCase();
    const limit = Math.min(30, Math.max(6, Number(req.query.limit) || 18));

    const facets: string[][] = [];
    if (projectType === 'plugin' || projectType === 'mod') {
      facets.push([`project_type:${projectType}`]);
    } else {
      facets.push(['project_type:plugin', 'project_type:mod']);
    }
    if (loader && MODRINTH_LOADERS.has(loader)) {
      if (loader === 'purpur') {
        facets.push(['categories:purpur', 'categories:paper', 'categories:spigot']);
      } else if (loader === 'paper') {
        facets.push(['categories:paper', 'categories:spigot', 'categories:bukkit']);
      } else {
        facets.push([`categories:${loader}`]);
      }
    }
    if (version && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(version)) {
      facets.push([`versions:${version}`]);
    }

    const params = new URLSearchParams({
      limit: String(limit),
      index: query ? 'relevance' : 'downloads',
      facets: JSON.stringify(facets),
    });
    if (query) {
      params.set('query', query);
    }

    try {
      const mrRes = await fetch(`https://api.modrinth.com/v2/search?${params.toString()}`, {
        headers: {
          'User-Agent': `${store.getSettings().panelName || 'AetherNode'}/1.0 (minecraft-panel)`,
        },
      });
      if (!mrRes.ok) {
        res.status(502).json({ error: `Modrinth API returned HTTP ${mrRes.status}` });
        return;
      }
      const data = (await mrRes.json()) as {
        hits?: Array<{
          project_id: string;
          slug: string;
          title: string;
          description: string;
          author: string;
          icon_url: string | null;
          downloads: number;
          project_type: string;
          categories?: string[];
          display_categories?: string[];
          versions?: string[];
        }>;
      };
      const items = (data.hits || []).map((hit) => {
        const cats = [...(hit.display_categories || []), ...(hit.categories || [])];
        const loaders = Array.from(
          new Set(cats.map((c) => c.toLowerCase()).filter((c) => MODRINTH_LOADERS.has(c)))
        );
        return {
          projectId: hit.project_id,
          slug: hit.slug,
          title: hit.title,
          description: hit.description,
          author: hit.author,
          iconUrl: hit.icon_url || null,
          downloads: hit.downloads,
          projectType: hit.project_type,
          categories: hit.display_categories || hit.categories || [],
          loaders,
          versions: hit.versions || [],
        };
      });
      res.json({ items });
    } catch (err) {
      res.status(502).json({ error: `Failed to reach Modrinth: ${(err as Error).message}` });
    }
  });

  app.get('/api/modrinth/project/:projectId/versions', requireAuth, async (req, res) => {
    const projectId = String(req.params.projectId || '').trim();
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(projectId)) {
      res.status(400).json({ error: 'Invalid Modrinth project ID' });
      return;
    }
    const loader = String(req.query.loader || '').trim().toLowerCase();
    const version = String(req.query.version || '').trim();

    const params = new URLSearchParams();
    if (loader && MODRINTH_LOADERS.has(loader)) {
      const loaderList =
        loader === 'purpur'
          ? ['purpur', 'paper', 'spigot', 'bukkit']
          : loader === 'paper'
            ? ['paper', 'spigot', 'bukkit']
            : [loader];
      params.set('loaders', JSON.stringify(loaderList));
    }
    if (version && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(version)) {
      params.set('game_versions', JSON.stringify([version]));
    }

    const qs = params.toString();
    const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version${qs ? `?${qs}` : ''}`;

    try {
      const mrRes = await fetch(url, {
        headers: {
          'User-Agent': `${store.getSettings().panelName || 'AetherNode'}/1.0 (minecraft-panel)`,
        },
      });
      if (!mrRes.ok) {
        res.status(502).json({ error: `Modrinth versions API returned HTTP ${mrRes.status}` });
        return;
      }
      const raw = (await mrRes.json()) as Array<{
        id: string;
        name: string;
        version_number: string;
        version_type: string;
        loaders: string[];
        game_versions: string[];
        date_published: string;
        downloads: number;
        files: Array<{ filename: string; url: string; size: number; primary: boolean }>;
      }>;
      const versions = raw
        .filter((v) => v.files && v.files.some((f) => f.filename.toLowerCase().endsWith('.jar')))
        .slice(0, 25)
        .map((v) => ({
          id: v.id,
          name: v.name,
          versionNumber: v.version_number,
          versionType: v.version_type,
          loaders: v.loaders || [],
          gameVersions: v.game_versions || [],
          datePublished: v.date_published,
          downloads: v.downloads,
          files: v.files.map((f) => ({
            filename: f.filename,
            url: f.url,
            size: f.size,
            primary: f.primary,
          })),
        }));
      res.json({ versions });
    } catch (err) {
      res.status(502).json({ error: `Failed to fetch Modrinth versions: ${(err as Error).message}` });
    }
  });

  app.post('/api/servers/:id/modrinth/install', requireAuth, async (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;

    const { projectId, projectTitle, loader, gameVersion, versionId } = req.body as {
      projectId?: string;
      projectTitle?: string;
      loader?: string;
      gameVersion?: string;
      versionId?: string;
    };

    const cleanProjectId = String(projectId || '').trim();
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cleanProjectId)) {
      res.status(400).json({ error: 'Invalid Modrinth project ID' });
      return;
    }

    const chosenLoader = String(loader || server.software).trim().toLowerCase();
    const chosenMcVer = String(gameVersion || server.version).trim();

    try {
      const mrRes = await fetch(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(cleanProjectId)}/version`,
        {
          headers: {
            'User-Agent': `${store.getSettings().panelName || 'AetherNode'}/1.0 (minecraft-panel)`,
          },
        }
      );
      if (!mrRes.ok) {
        res.status(502).json({ error: `Modrinth versions lookup failed (HTTP ${mrRes.status})` });
        return;
      }

      const allVersions = (await mrRes.json()) as Array<{
        id: string;
        name: string;
        version_number: string;
        loaders: string[];
        game_versions: string[];
        files: Array<{ filename: string; url: string; size: number; primary: boolean }>;
      }>;

      const jarVersions = allVersions.filter((v) =>
        v.files?.some((f) => f.filename.toLowerCase().endsWith('.jar'))
      );
      if (jarVersions.length === 0) {
        res.status(404).json({ error: 'No .jar release files available on Modrinth for this project' });
        return;
      }

      const compatibleLoaderAliases =
        chosenLoader === 'purpur'
          ? ['purpur', 'paper', 'spigot', 'bukkit']
          : chosenLoader === 'paper'
            ? ['paper', 'purpur', 'spigot', 'bukkit']
            : chosenLoader === 'spigot'
              ? ['spigot', 'bukkit', 'paper']
              : [chosenLoader];

      const matchesLoader = (v: (typeof jarVersions)[number]) =>
        v.loaders?.some((l) => compatibleLoaderAliases.includes(l.toLowerCase()));
      const matchesGameVer = (v: (typeof jarVersions)[number]) =>
        !chosenMcVer || chosenMcVer === 'any' || v.game_versions?.includes(chosenMcVer);

      let chosenVersion = versionId
        ? jarVersions.find((v) => v.id === versionId)
        : undefined;
      if (!chosenVersion) {
        chosenVersion =
          jarVersions.find((v) => matchesLoader(v) && matchesGameVer(v)) ||
          jarVersions.find((v) => matchesLoader(v)) ||
          jarVersions.find((v) => matchesGameVer(v)) ||
          jarVersions[0];
      }

      const primaryFile =
        chosenVersion.files.find((f) => f.primary && f.filename.toLowerCase().endsWith('.jar')) ||
        chosenVersion.files.find((f) => f.filename.toLowerCase().endsWith('.jar'));
      if (!primaryFile) {
        res.status(404).json({ error: 'No downloadable .jar file found in selected version' });
        return;
      }

      const parsedUrl = new URL(primaryFile.url);
      if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname.endsWith('modrinth.com')) {
        res.status(400).json({ error: 'Untrusted Modrinth download URL rejected' });
        return;
      }

      if (primaryFile.size > 96 * 1024 * 1024) {
        res.status(400).json({ error: 'Modrinth file exceeds 96 MB safety limit' });
        return;
      }

      const fileRes = await fetch(primaryFile.url, {
        headers: {
          'User-Agent': `${store.getSettings().panelName || 'AetherNode'}/1.0 (minecraft-panel)`,
        },
      });
      if (!fileRes.ok) {
        res.status(502).json({ error: `Failed to download .jar from Modrinth (HTTP ${fileRes.status})` });
        return;
      }

      const buf = Buffer.from(await fileRes.arrayBuffer());
      const modLoaders = ['forge', 'fabric', 'neoforge', 'quilt'];
      const targetFolder: 'mods' | 'plugins' = modLoaders.includes(chosenLoader)
        ? 'mods'
        : getPluginOrModFolder(server.software);

      const savedFileName = writeDownloadedPackageBuffer(
        server,
        targetFolder,
        primaryFile.filename,
        buf
      );

      runtime.appendLog(
        server.id,
        'SYSTEM',
        'Modrinth',
        `Installed ${projectTitle || cleanProjectId} (${savedFileName}) for ${chosenLoader} into /${targetFolder}`
      );

      res.json({
        ok: true,
        installedFile: savedFileName,
        folder: targetFolder,
        versionNumber: chosenVersion.version_number,
        items: listPluginsOrMods(server.id, server.software),
        server: runtime.enrichServer(server),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/optimize', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { jvmPreset, antiLagTuning, autoRestartEnabled } = req.body as {
      jvmPreset?: JvmPreset;
      antiLagTuning?: boolean;
      autoRestartEnabled?: boolean;
    };

    const preset: JvmPreset =
      jvmPreset && ['aikar', 'zgc', 'balanced'].includes(jvmPreset) ? jvmPreset : server.jvmPreset;

    try {
      const result = applyOptimizationPreset(server, preset, Boolean(antiLagTuning));
      const updated = store.updateServer(server.id, {
        jvmPreset: preset,
        autoRestartEnabled:
          typeof autoRestartEnabled === 'boolean' ? autoRestartEnabled : server.autoRestartEnabled,
      })!;
      runtime.appendLog(
        server.id,
        'SYSTEM',
        'Optimizer',
        `Applied ${preset.toUpperCase()} JVM optimization (${result.updatedFiles.join(', ')})`
      );
      res.json({ ...result, server: runtime.enrichServer(updated) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/servers/:id/backups', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({ backups: listBackups(server.id) });
  });

  app.post('/api/servers/:id/backups', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { label } = req.body as { label?: string };
    try {
      const backup = createBackup(server, String(label || 'manual-snapshot'));
      runtime.appendLog(server.id, 'SYSTEM', 'Backup', `Created snapshot "${backup.name}" (${backup.sizeMb} MB)`);
      res.status(201).json({ backup, backups: listBackups(server.id), server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/backups/:backupId/restore', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      restoreBackup(server.id, String(req.params.backupId || ''));
      runtime.appendLog(server.id, 'SYSTEM', 'Backup', `Restored snapshot ${req.params.backupId}`);
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/backups/:backupId', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      deleteBackup(server.id, String(req.params.backupId || ''));
      res.json({ ok: true, backups: listBackups(server.id), server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/tunnel', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { enabled, publicAddress, customIp, claimCode, protocol, tomlContent } = req.body as {
      enabled?: boolean;
      publicAddress?: string;
      customIp?: string;
      claimCode?: string;
      protocol?: 'tcp' | 'tcp+udp';
      tomlContent?: string;
    };
    try {
      const updated = runtime.updatePlayitTunnel(server.id, {
        enabled,
        publicAddress,
        customIp,
        claimCode,
        protocol,
        tomlContent,
      });
      res.json({ server: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------------------------------------------------------------
  // Expanded Admin Privileges & Panel Customization Routes
  // ---------------------------------------------------------------------------
  app.get('/api/admin/node', requireAuth, requireAdmin, (_req, res) => {
    res.json(runtime.getAdminSnapshot());
  });

  app.post('/api/admin/nodes', requireAuth, requireAdmin, (req, res) => {
    const { name, fqdn, daemonPort, location, totalCpuCores, totalRamMb, totalDiskMb } = req.body as {
      name?: string;
      fqdn?: string;
      daemonPort?: number;
      location?: string;
      totalCpuCores?: number;
      totalRamMb?: number;
      totalDiskMb?: number;
    };

    const cleanName = String(name || '').trim();
    const cleanFqdn = String(fqdn || '').trim();
    if (cleanName.length < 2 || cleanName.length > 40) {
      res.status(400).json({ error: 'Node name must be between 2 and 40 characters' });
      return;
    }
    if (cleanFqdn.length < 2 || cleanFqdn.length > 80) {
      res.status(400).json({ error: 'Node FQDN or host IP is required' });
      return;
    }

    const node = store.addNode({
      id: `node_${crypto.randomBytes(4).toString('hex')}`,
      name: cleanName,
      fqdn: cleanFqdn,
      daemonPort:
        typeof daemonPort === 'number' && daemonPort >= 1 && daemonPort <= 65535
          ? Math.round(daemonPort)
          : 8080,
      location: String(location || 'Remote Wings Node').trim().slice(0, 48),
      isBuiltin: false,
      totalCpuCores:
        typeof totalCpuCores === 'number' && totalCpuCores >= 1 && totalCpuCores <= 128
          ? Math.round(totalCpuCores)
          : 4,
      totalRamMb:
        typeof totalRamMb === 'number' && totalRamMb >= 1024 && totalRamMb <= 1048576
          ? Math.round(totalRamMb)
          : 16384,
      totalDiskMb:
        typeof totalDiskMb === 'number' && totalDiskMb >= 4096 && totalDiskMb <= 4194304
          ? Math.round(totalDiskMb)
          : 102400,
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({ node, snapshot: runtime.getAdminSnapshot() });
  });

  app.delete('/api/admin/nodes/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    if (id === 'local-node') {
      res.status(400).json({ error: 'Cannot delete the built-in local node' });
      return;
    }
    const deleted = store.deleteNode(id);
    if (!deleted) {
      res.status(404).json({ error: 'Node not found' });
      return;
    }
    res.json(runtime.getAdminSnapshot());
  });

  app.put('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
    const {
      panelName,
      panelLogo,
      tagline,
      accentColor,
      nodeName,
      defaultRamMb,
      defaultCpuCores,
      defaultDiskMb,
      hibernationHours,
      hibernationDeleteHours,
      wakeOnJoinEnabled,
      enforceIpLimit,
    } = req.body as Partial<{
      panelName: string;
      panelLogo: string;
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
    }>;

    const patch: Record<string, unknown> = {};
    if (typeof panelName === 'string' && panelName.trim().length >= 2) {
      patch.panelName = panelName.trim().slice(0, 32);
    }
    if (typeof panelLogo === 'string') {
      if (panelLogo === '') {
        patch.panelLogo = '';
      } else if (
        /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(panelLogo) &&
        panelLogo.length <= 2 * 1024 * 1024
      ) {
        patch.panelLogo = panelLogo;
      }
    }
    if (typeof tagline === 'string' && tagline.trim().length >= 2) {
      patch.tagline = tagline.trim().slice(0, 80);
    }
    if (accentColor && VALID_ACCENTS.includes(accentColor)) {
      patch.accentColor = accentColor;
    }
    if (typeof nodeName === 'string' && nodeName.trim().length >= 2) {
      patch.nodeName = nodeName.trim().slice(0, 32);
    }
    if (typeof defaultRamMb === 'number' && defaultRamMb >= 512 && defaultRamMb <= 65536) {
      patch.defaultRamMb = Math.round(defaultRamMb);
    }
    if (typeof defaultCpuCores === 'number' && defaultCpuCores >= 1 && defaultCpuCores <= 32) {
      patch.defaultCpuCores = Math.round(defaultCpuCores);
    }
    if (typeof defaultDiskMb === 'number' && defaultDiskMb >= 1024 && defaultDiskMb <= 262144) {
      patch.defaultDiskMb = Math.round(defaultDiskMb);
    }
    if (typeof hibernationHours === 'number' && hibernationHours >= 1 && hibernationHours <= 72) {
      patch.hibernationHours = Math.round(hibernationHours);
    }
    if (
      typeof hibernationDeleteHours === 'number' &&
      hibernationDeleteHours >= 1 &&
      hibernationDeleteHours <= 720
    ) {
      patch.hibernationDeleteHours = Math.round(hibernationDeleteHours);
    }
    if (typeof wakeOnJoinEnabled === 'boolean') {
      patch.wakeOnJoinEnabled = wakeOnJoinEnabled;
    }
    if (typeof enforceIpLimit === 'boolean') {
      patch.enforceIpLimit = enforceIpLimit;
    }

    const updated = store.updateSettings(patch);
    runtime.broadcast({ type: 'settings:update', payload: updated });
    res.json({ settings: updated, snapshot: runtime.getAdminSnapshot() });
  });

  app.post('/api/admin/reset-panel', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { mode } = req.body as { mode?: 'servers' | 'everything' };
    const cleanMode: 'servers' | 'everything' = mode === 'everything' ? 'everything' : 'servers';
    runtime.resetPanel(cleanMode, req.authUser?.id);
    res.json(runtime.getAdminSnapshot());
  });

  app.post('/api/admin/servers/:id/power', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const { action } = req.body as { action?: 'start' | 'stop' | 'restart' | 'wake' };
    try {
      if (action === 'stop') {
        runtime.stopServer(id, false);
      } else if (action === 'restart') {
        runtime.restartServer(id);
      } else if (action === 'wake' || action === 'start') {
        runtime.startServer(id, action === 'wake' ? 'wake' : 'start');
      } else {
        res.status(400).json({ error: 'Invalid admin power action' });
        return;
      }
      res.json(runtime.getAdminSnapshot());
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/servers/:id/quota', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const srv = store.getServerById(id);
    if (!srv) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const { ramLimitMb, cpuCores, diskLimitMb, name } = req.body as {
      ramLimitMb?: number;
      cpuCores?: number;
      diskLimitMb?: number;
      name?: string;
    };

    const patch: Partial<ServerRecord> = {};
    if (typeof ramLimitMb === 'number' && ramLimitMb >= 512 && ramLimitMb <= 65536) {
      patch.ramLimitMb = Math.round(ramLimitMb);
    }
    if (typeof cpuCores === 'number' && cpuCores >= 1 && cpuCores <= 32) {
      patch.cpuCores = Math.round(cpuCores);
    }
    if (typeof diskLimitMb === 'number' && diskLimitMb >= 1024 && diskLimitMb <= 262144) {
      patch.diskLimitMb = Math.round(diskLimitMb);
    }
    if (typeof name === 'string' && name.trim().length >= 2) {
      patch.name = name.trim().slice(0, 36);
    }

    store.updateServer(id, patch);
    res.json(runtime.getAdminSnapshot());
  });

  app.delete('/api/admin/servers/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const srv = store.getServerById(id);
    if (!srv) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    runtime.deleteServerCompletely(id, 'Deleted by administrator');
    res.json(runtime.getAdminSnapshot());
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
    const { username, email, password, role } = req.body as {
      username?: string;
      email?: string;
      password?: string;
      role?: UserRole;
    };
    const cleanU = String(username || '').trim();
    const cleanE = String(email || '').trim().toLowerCase();
    const cleanP = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanU)) {
      res.status(400).json({ error: 'Username must be 3-24 characters' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanE)) {
      res.status(400).json({ error: 'Invalid email address' });
      return;
    }
    if (cleanP.length < 5) {
      res.status(400).json({ error: 'Password must be at least 5 characters' });
      return;
    }
    if (store.findUserByEmailOrUsername(cleanU) || store.findUserByEmailOrUsername(cleanE)) {
      res.status(409).json({ error: 'Username or email already exists' });
      return;
    }

    const user: StoredUser = {
      id: crypto.randomUUID(),
      username: cleanU,
      email: cleanE,
      passwordHash: hashPassword(cleanP),
      role: role === 'admin' ? 'admin' : 'user',
      registeredIp: 'admin-created',
      mustChangePassword: false,
      createdAt: new Date().toISOString(),
    };
    store.addUser(user);
    res.status(201).json(runtime.getAdminSnapshot());
  });

  app.patch('/api/admin/users/:id/role', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '');
    const { role } = req.body as { role?: UserRole };
    if (targetId === req.authUser?.id && role !== 'admin') {
      res.status(400).json({ error: 'You cannot demote your own active admin session' });
      return;
    }
    const target = store.findUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    store.updateUser(targetId, { role: role === 'admin' ? 'admin' : 'user' });
    res.json(runtime.getAdminSnapshot());
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '');
    if (targetId === req.authUser?.id) {
      res.status(400).json({ error: 'You cannot delete your own active admin account' });
      return;
    }
    const target = store.findUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    for (const srv of store.getServersByOwner(targetId)) {
      if (srv.status === 'online' || srv.status === 'starting') {
        runtime.stopServer(srv.id, false);
      }
      deleteServerWorkspace(srv.id);
      store.deleteServer(srv.id);
    }
    store.deleteUser(targetId);
    res.json(runtime.getAdminSnapshot());
  });

  // ---------------------------------------------------------------------------
  // Frontend Serving (Vite dev middleware or dist static build)
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    if (disableHmr) {
      app.get(['/@vite/client', '/bundledDevClient.mjs'], (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const settings = store.getSettings();
    console.log(`${settings.panelName} listening on http://0.0.0.0:${PORT} (Node: ${settings.nodeName})`);
  });
}

startApplication().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
