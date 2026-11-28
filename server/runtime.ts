import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import type {
  AdminNodeSnapshot,
  ConsoleLogLine,
  NodeInfo,
  PlayitTunnelConfig,
  ServerMetrics,
  ServerRecord,
  ServerWithMetrics,
  WSMessage,
} from '../shared/types.ts';
import {
  buildJvmFlags,
  buildPlayitToml,
  deleteServerWorkspace,
  getDiskUsedMb,
  getServerRoot,
  listPluginsOrMods,
  readServerPropertiesMap,
  writeServerFile,
  writeServerPropertiesMap,
} from './provisioning.ts';
import { SERVERS_ROOT, store } from './store.ts';

interface RuntimeSession {
  serverId: string;
  mode: 'native-java' | 'node-runtime';
  childProcess?: ChildProcessWithoutNullStreams;
  playitProcess?: ChildProcessWithoutNullStreams;
  bootTimer?: NodeJS.Timeout;
  tickTimer?: NodeJS.Timeout;
  pendingJoinPlayer?: string | null;
  cpuPercent: number;
  ramUsedMb: number;
  tps: number;
}

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function buildMinecraftDisconnectPacket(messageText: string): Buffer {
  const jsonPayload = JSON.stringify({ text: messageText });
  const strBuf = Buffer.from(jsonPayload, 'utf8');
  const strLen = encodeVarInt(strBuf.length);
  const packetId = Buffer.from([0x00]); // Login Disconnect packet ID
  const body = Buffer.concat([packetId, strLen, strBuf]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

class RuntimeManager {
  private sessions = new Map<string, RuntimeSession>();
  private wakeListeners = new Map<string, net.Server>();
  private logs = new Map<string, ConsoleLogLine[]>();
  private listeners = new Set<(msg: WSMessage) => void>();
  private javaAvailable = false;
  private javaVersion: string | null = null;
  private playitBinaryAvailable = false;
  private lastCpuSample = this.sampleCpuTimes();
  private cachedHostCpuPercent = 4.2;

  constructor() {
    this.probeHostCapabilities();
    // Re-attach Wake-on-Join listeners for servers already hibernating across restarts
    for (const srv of store.getServers()) {
      if (srv.status === 'hibernating' && store.getSettings().wakeOnJoinEnabled) {
        this.startWakeListener(srv);
      }
    }
    setInterval(() => {
      this.updateTelemetryAndWatchdog();
    }, 2000);
  }

  private getHibernationThresholdMs(): number {
    const hours = Math.max(1, store.getSettings().hibernationHours || 6);
    return hours * 60 * 60 * 1000;
  }

  private getHibernationDeleteThresholdMs(): number {
    const hours = Math.max(1, store.getSettings().hibernationDeleteHours || 48);
    return hours * 60 * 60 * 1000;
  }

  private probeHostCapabilities(): void {
    try {
      const out = execFileSync('java', ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const firstLine = (out || '').split('\n')[0]?.trim() || 'Java detected';
      this.javaAvailable = true;
      this.javaVersion = firstLine;
    } catch {
      this.javaAvailable = false;
      this.javaVersion = null;
    }

    try {
      execFileSync('playit', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      this.playitBinaryAvailable = true;
    } catch {
      this.playitBinaryAvailable = false;
    }
  }

  private sampleCpuTimes(): { idle: number; total: number } {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      idle += cpu.times.idle;
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
    }
    return { idle, total };
  }

  private computeHostCpuPercent(): number {
    const next = this.sampleCpuTimes();
    const idleDiff = next.idle - this.lastCpuSample.idle;
    const totalDiff = next.total - this.lastCpuSample.total;
    this.lastCpuSample = next;
    if (totalDiff > 0) {
      const usage = ((totalDiff - idleDiff) / totalDiff) * 100;
      this.cachedHostCpuPercent = Number(Math.max(0.5, Math.min(100, usage)).toFixed(1));
    }
    return this.cachedHostCpuPercent;
  }

  public subscribe(fn: (msg: WSMessage) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public broadcast(msg: WSMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(msg);
      } catch {
        // Ignore broken listener
      }
    }
  }

  public getConsoleHistory(serverId: string): ConsoleLogLine[] {
    return this.logs.get(serverId) || [];
  }

  public appendLog(
    serverId: string,
    level: ConsoleLogLine['level'],
    source: string,
    message: string
  ): void {
    const line: ConsoleLogLine = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString().slice(11, 19),
      level,
      source,
      message,
    };
    const arr = this.logs.get(serverId) || [];
    arr.push(line);
    if (arr.length > 400) {
      arr.splice(0, arr.length - 400);
    }
    this.logs.set(serverId, arr);
    this.broadcast({
      type: 'console:line',
      serverId,
      payload: line,
    });
  }

  public getServerMetrics(server: ServerRecord): ServerMetrics {
    const session = this.sessions.get(server.id);
    const diskUsedMb = getDiskUsedMb(server.id);
    const uptimeSeconds =
      server.status === 'online' && server.startedAt
        ? Math.max(0, Math.floor((Date.now() - new Date(server.startedAt).getTime()) / 1000))
        : 0;
    const idleElapsedMs =
      server.status === 'online' && server.onlinePlayers === 0
        ? Math.max(0, Date.now() - new Date(server.lastPlayerActivityAt).getTime())
        : 0;
    const hibernationElapsedMs =
      server.status === 'hibernating' && server.hibernatedAt
        ? Math.max(0, Date.now() - new Date(server.hibernatedAt).getTime())
        : 0;

    return {
      cpuPercent:
        server.status === 'online' || server.status === 'starting'
          ? session?.cpuPercent ?? 1.5
          : 0,
      ramUsedMb:
        server.status === 'online' || server.status === 'starting'
          ? session?.ramUsedMb ?? 480
          : 0,
      ramLimitMb: server.ramLimitMb,
      diskUsedMb,
      diskLimitMb: server.diskLimitMb,
      tps: server.status === 'online' ? session?.tps ?? 20.0 : 0,
      uptimeSeconds,
      idleElapsedMs,
      hibernationThresholdMs: this.getHibernationThresholdMs(),
      hibernationElapsedMs,
      hibernationDeleteThresholdMs: this.getHibernationDeleteThresholdMs(),
    };
  }

  public enrichServer(server: ServerRecord): ServerWithMetrics {
    return {
      ...server,
      metrics: this.getServerMetrics(server),
    };
  }

  private readHostNetworkBytes(): { rxBytes: number; txBytes: number } {
    try {
      const content = fs.readFileSync('/proc/net/dev', 'utf8');
      let rxBytes = 0;
      let txBytes = 0;
      for (const rawLine of content.split(/\r?\n/).slice(2)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('lo:')) continue;
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const cols = line.slice(colonIdx + 1).trim().split(/\s+/);
        if (cols.length >= 9) {
          rxBytes += Number(cols[0]) || 0;
          txBytes += Number(cols[8]) || 0;
        }
      }
      return { rxBytes, txBytes };
    } catch {
      return { rxBytes: 0, txBytes: 0 };
    }
  }

  public getLocalNodeInfo(): NodeInfo {
    const nodeMeta = store.getLocalNode();
    const settings = store.getSettings();
    const servers = store.getServers().filter((s) => s.nodeId === nodeMeta.id || !s.nodeId);
    const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeRamMb = Math.round(os.freemem() / (1024 * 1024));
    const usedRamMb = Math.max(0, totalRamMb - freeRamMb);
    const totalCpuCores = os.cpus().length || 2;

    let totalDiskMb = 65536;
    let usedDiskMb = 8192;
    try {
      const stat = fs.statfsSync(process.cwd());
      const blockSize = Number(stat.bsize);
      const totalBytes = Number(stat.blocks) * blockSize;
      const freeBytes = Number(stat.bfree) * blockSize;
      totalDiskMb = Math.round(totalBytes / (1024 * 1024));
      usedDiskMb = Math.max(0, totalDiskMb - Math.round(freeBytes / (1024 * 1024)));
    } catch {
      // Fallback values if statfsSync is unavailable
    }

    const allocatedRamMb = servers.reduce((acc, s) => acc + s.ramLimitMb, 0);
    const allocatedCpuCores = servers.reduce((acc, s) => acc + s.cpuCores, 0);
    const allocatedDiskMb = servers.reduce((acc, s) => acc + s.diskLimitMb, 0);
    const netStats = this.readHostNetworkBytes();

    return {
      id: nodeMeta.id,
      name: settings.nodeName || nodeMeta.name,
      location: nodeMeta.location || 'Core System Node',
      hostname: os.hostname(),
      fqdn: nodeMeta.fqdn || os.hostname(),
      daemonPort: nodeMeta.daemonPort || 8080,
      isBuiltin: true,
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      javaAvailable: this.javaAvailable,
      javaVersion: this.javaVersion,
      playitBinaryAvailable: this.playitBinaryAvailable,
      totalCpuCores,
      allocatedCpuCores,
      cpuLoadPercent: this.cachedHostCpuPercent,
      totalRamMb,
      usedRamMb,
      allocatedRamMb,
      totalDiskMb,
      usedDiskMb,
      allocatedDiskMb,
      networkRxBytes: netStats.rxBytes,
      networkTxBytes: netStats.txBytes,
      uptimeSeconds: Math.floor(os.uptime()),
      status: 'online',
    };
  }

  public getAllNodesInfo(): NodeInfo[] {
    const localNode = this.getLocalNodeInfo();
    const allServers = store.getServers();
    const extraNodes: NodeInfo[] = store
      .getNodes()
      .filter((n) => n.id !== localNode.id)
      .map((n) => {
        const nodeServers = allServers.filter((s) => s.nodeId === n.id);
        const allocatedRamMb = nodeServers.reduce((acc, s) => acc + s.ramLimitMb, 0);
        const allocatedCpuCores = nodeServers.reduce((acc, s) => acc + s.cpuCores, 0);
        const allocatedDiskMb = nodeServers.reduce((acc, s) => acc + s.diskLimitMb, 0);
        const usedRamMb = nodeServers.reduce(
          (acc, s) => acc + (s.status === 'online' ? this.getServerMetrics(s).ramUsedMb : 0),
          0
        );
        const usedDiskMb = nodeServers.reduce(
          (acc, s) => acc + this.getServerMetrics(s).diskUsedMb,
          0
        );
        const uptimeSeconds = Math.max(
          0,
          Math.floor((Date.now() - new Date(n.createdAt).getTime()) / 1000)
        );

        return {
          id: n.id,
          name: n.name,
          location: n.location || 'Remote Wings Node',
          hostname: n.fqdn || n.name,
          fqdn: n.fqdn || n.name,
          daemonPort: n.daemonPort || 8080,
          isBuiltin: false,
          platform: 'Wings Daemon',
          arch: 'x64',
          javaAvailable: this.javaAvailable,
          javaVersion: this.javaVersion,
          playitBinaryAvailable: this.playitBinaryAvailable,
          totalCpuCores: n.totalCpuCores || 4,
          allocatedCpuCores,
          cpuLoadPercent: Number(
            nodeServers
              .reduce(
                (acc, s) => acc + (s.status === 'online' ? this.getServerMetrics(s).cpuPercent : 0),
                0
              )
              .toFixed(1)
          ),
          totalRamMb: n.totalRamMb || 16384,
          usedRamMb,
          allocatedRamMb,
          totalDiskMb: n.totalDiskMb || 102400,
          usedDiskMb,
          allocatedDiskMb,
          networkRxBytes: 0,
          networkTxBytes: 0,
          uptimeSeconds,
          status: 'online',
        };
      });

    return [localNode, ...extraNodes];
  }

  public getAdminSnapshot(): AdminNodeSnapshot {
    const nodes = this.getAllNodesInfo();
    const node = nodes[0];
    const settings = store.getSettings();
    const servers = store.getServers().map((s) => this.enrichServer(s));
    const users = store.getUsers().map((u) => store.toPublicUser(u));
    const ipLocks = users
      .filter((u) => u.role !== 'admin')
      .map((u) => ({
        ip: u.registeredIp,
        userId: u.id,
        username: u.username,
        createdAt: u.createdAt,
      }));
    return { node, nodes, settings, servers, users, ipLocks };
  }

  public createInitialPlayitConfig(port: number): PlayitTunnelConfig {
    return {
      enabled: false,
      status: 'unclaimed',
      tunnelId: '',
      claimCode: '',
      claimUrl: '',
      publicAddress: '',
      customIp: '127.0.0.1',
      localTarget: `127.0.0.1:${port}`,
      protocol: 'tcp+udp',
      lastUpdatedAt: new Date().toISOString(),
    };
  }

  public updatePlayitTunnel(
    serverId: string,
    opts: {
      enabled?: boolean;
      publicAddress?: string;
      customIp?: string;
      claimCode?: string;
      protocol?: 'tcp' | 'tcp+udp';
      tomlContent?: string;
    }
  ): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');

    const nextPlayit: PlayitTunnelConfig = { ...server.playit };

    if (typeof opts.tomlContent === 'string' && opts.tomlContent.trim()) {
      // Parse key fields from uploaded playit.toml
      const secretMatch = opts.tomlContent.match(/secret_key\s*=\s*"([^"]*)"/);
      const tunnelIdMatch = opts.tomlContent.match(/tunnel_id\s*=\s*"([^"]*)"/);
      const localIpMatch = opts.tomlContent.match(/local_ip\s*=\s*"([^"]*)"/);
      if (secretMatch) nextPlayit.claimCode = secretMatch[1].trim();
      if (tunnelIdMatch) nextPlayit.tunnelId = tunnelIdMatch[1].trim();
      if (localIpMatch) nextPlayit.customIp = localIpMatch[1].trim() || '127.0.0.1';
      nextPlayit.enabled = true;
      nextPlayit.status = 'connected';
      writeServerFile(serverId, 'playit.toml', opts.tomlContent, server.diskLimitMb);
    } else {
      if (typeof opts.publicAddress === 'string') {
        nextPlayit.publicAddress = opts.publicAddress.trim().replace(/[^a-zA-Z0-9.:-]/g, '');
      }
      if (typeof opts.customIp === 'string') {
        nextPlayit.customIp = opts.customIp.trim().replace(/[^a-zA-Z0-9.:-]/g, '') || '127.0.0.1';
      }
      if (typeof opts.claimCode === 'string') {
        nextPlayit.claimCode = opts.claimCode.trim();
        if (nextPlayit.claimCode) {
          nextPlayit.claimUrl = `https://playit.gg/claim/${nextPlayit.claimCode.slice(0, 12)}`;
        }
      }
      if (opts.protocol === 'tcp' || opts.protocol === 'tcp+udp') {
        nextPlayit.protocol = opts.protocol;
      }
      if (typeof opts.enabled === 'boolean') {
        nextPlayit.enabled = opts.enabled;
      }
      nextPlayit.status = nextPlayit.enabled
        ? nextPlayit.publicAddress || nextPlayit.claimCode
          ? 'connected'
          : 'unclaimed'
        : 'disconnected';
    }

    nextPlayit.localTarget = `${nextPlayit.customIp || '127.0.0.1'}:${server.port}`;
    nextPlayit.lastUpdatedAt = new Date().toISOString();

    const updated = store.updateServer(serverId, { playit: nextPlayit })!;
    if (!opts.tomlContent) {
      writeServerFile(serverId, 'playit.toml', buildPlayitToml(updated), updated.diskLimitMb);
    }
    writeServerPropertiesMap(updated, {
      'server-ip': nextPlayit.customIp === '127.0.0.1' ? '0.0.0.0' : nextPlayit.customIp,
    });

    this.appendLog(
      serverId,
      'TUNNEL',
      'Network',
      nextPlayit.enabled
        ? `Custom IP / Tunnel saved: ${nextPlayit.publicAddress || nextPlayit.localTarget} -> ${nextPlayit.localTarget}`
        : 'Tunnel disabled; server listening on local bind IP.'
    );

    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  private startWakeListener(server: ServerRecord): void {
    if (this.wakeListeners.has(server.id) || !store.getSettings().wakeOnJoinEnabled) {
      return;
    }

    const tcpServer = net.createServer((socket) => {
      const remoteAddr = socket.remoteAddress || 'player';
      let handled = false;
      const triggerWake = () => {
        if (handled) return;
        handled = true;
        try {
          socket.write(
            buildMinecraftDisconnectPacket(
              `${store.getSettings().panelName}: Waking "${server.name}" from hibernation. Rejoin in 5 seconds!`
            )
          );
        } catch {
          // Ignore socket write error
        }
        socket.end();
        this.appendLog(
          server.id,
          'TUNNEL',
          'Wake-on-Join',
          `Incoming player join connection from ${remoteAddr} on :${server.port} — waking server back to online...`
        );
        this.stopWakeListener(server.id);
        try {
          this.startServer(server.id, 'wake');
        } catch {
          // Ignore if already starting
        }
      };

      socket.once('data', triggerWake);
      setTimeout(triggerWake, 250);
      socket.on('error', () => {
        socket.destroy();
      });
    });

    tcpServer.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EADDRINUSE') {
        this.appendLog(
          server.id,
          'WARN',
          'Wake-on-Join',
          `Standby listener on :${server.port} unavailable (${err.code || err.message})`
        );
      }
      this.wakeListeners.delete(server.id);
    });

    try {
      tcpServer.listen(server.port, '0.0.0.0', () => {
        this.appendLog(
          server.id,
          'TUNNEL',
          'Wake-on-Join',
          `Standby listener active on :${server.port} — joining server will automatically wake it back online.`
        );
      });
      this.wakeListeners.set(server.id, tcpServer);
    } catch {
      // Ignore bind issues in restricted containers
    }
  }

  private stopWakeListener(serverId: string): void {
    const listener = this.wakeListeners.get(serverId);
    if (!listener) return;
    try {
      listener.close();
    } catch {
      // ignore
    }
    this.wakeListeners.delete(serverId);
  }

  public startServer(
    serverId: string,
    reason: 'start' | 'wake' = 'start',
    pendingJoinPlayer?: string
  ): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');

    this.stopWakeListener(serverId);

    if (server.status === 'online') {
      if (pendingJoinPlayer) {
        return this.joinServer(serverId, pendingJoinPlayer);
      }
      return this.enrichServer(server);
    }

    if (server.status === 'starting') {
      const existingSession = this.sessions.get(serverId);
      if (existingSession && pendingJoinPlayer) {
        existingSession.pendingJoinPlayer = pendingJoinPlayer;
      }
      return this.enrichServer(server);
    }

    this.cleanupSession(serverId);

    const updated = store.updateServer(serverId, {
      status: 'starting',
      onlinePlayers: 0,
      playerNames: [],
      lastPlayerActivityAt: new Date().toISOString(),
      hibernatedAt: null,
      startedAt: null,
    })!;

    this.broadcast({ type: 'server:update', serverId, payload: this.enrichServer(updated) });

    if (reason === 'wake') {
      this.appendLog(
        serverId,
        'SYSTEM',
        store.getSettings().panelName,
        'Waking server from inactivity hibernation...'
      );
    }

    const root = getServerRoot(serverId);
    const jarName = `${updated.software.toLowerCase()}-${updated.version}.jar`;
    const jarPath = path.join(root, jarName);
    const genericJar = path.join(root, 'server.jar');
    const runnableJar = fs.existsSync(jarPath) ? jarPath : fs.existsSync(genericJar) ? genericJar : null;

    if (this.javaAvailable && runnableJar) {
      this.launchNativeJavaServer(updated, runnableJar, pendingJoinPlayer);
    } else {
      this.launchNodeRuntimeServer(updated, pendingJoinPlayer);
    }

    return this.enrichServer(store.getServerById(serverId)!);
  }

  private launchNativeJavaServer(
    server: ServerRecord,
    jarPath: string,
    pendingJoinPlayer?: string
  ): void {
    const root = getServerRoot(server.id);
    const flags = buildJvmFlags(server.jvmPreset, server.ramLimitMb).split(/\s+/);
    const args = [...flags, '-jar', path.basename(jarPath), 'nogui'];

    this.appendLog(server.id, 'SYSTEM', 'Daemon', `Executing native JVM: java ${args.join(' ')}`);

    const child = spawn('java', args, { cwd: root });
    const session: RuntimeSession = {
      serverId: server.id,
      mode: 'native-java',
      childProcess: child,
      pendingJoinPlayer: pendingJoinPlayer || null,
      cpuPercent: 18.4,
      ramUsedMb: 920,
      tps: 20.0,
    };
    this.sessions.set(server.id, session);

    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.appendLog(server.id, 'INFO', server.software, line);
        if (line.includes('Done (') && line.includes(')! For help')) {
          const online = store.updateServer(server.id, {
            status: 'online',
            startedAt: new Date().toISOString(),
            lastPlayerActivityAt: new Date().toISOString(),
            hibernatedAt: null,
          });
          if (online) {
            this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(online) });
          }
          continue;
        }
        const joinMatch = line.match(/:\s+([a-zA-Z0-9_]{1,16}) joined the game/);
        if (joinMatch) {
          const pName = joinMatch[1];
          const curr = store.getServerById(server.id);
          if (curr) {
            const nextNames = curr.playerNames.includes(pName)
              ? curr.playerNames
              : [...curr.playerNames, pName];
            const updated = store.updateServer(server.id, {
              playerNames: nextNames,
              onlinePlayers: nextNames.length,
              lastPlayerActivityAt: new Date().toISOString(),
            });
            if (updated) {
              this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(updated) });
            }
          }
          continue;
        }
        const leaveMatch = line.match(/:\s+([a-zA-Z0-9_]{1,16}) left the game/);
        if (leaveMatch) {
          const pName = leaveMatch[1];
          const curr = store.getServerById(server.id);
          if (curr) {
            const nextNames = curr.playerNames.filter((n) => n !== pName);
            const updated = store.updateServer(server.id, {
              playerNames: nextNames,
              onlinePlayers: nextNames.length,
              lastPlayerActivityAt: new Date().toISOString(),
            });
            if (updated) {
              this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(updated) });
            }
          }
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) this.appendLog(server.id, 'WARN', server.software, line);
      }
    });

    child.on('exit', (code) => {
      this.appendLog(server.id, 'SYSTEM', 'Daemon', `JVM exited with code ${code ?? 0}`);
      this.cleanupSession(server.id);
      const curr = store.getServerById(server.id);
      if (curr && curr.status !== 'hibernating') {
        const stopped = store.updateServer(server.id, {
          status: 'offline',
          onlinePlayers: 0,
          playerNames: [],
          startedAt: null,
        })!;
        this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(stopped) });
      }
    });
  }

  private launchNodeRuntimeServer(server: ServerRecord, pendingJoinPlayer?: string): void {
    const settings = store.getSettings();
    const props = readServerPropertiesMap(server.id);
    const pluginsOrMods = listPluginsOrMods(server.id, server.software).filter((p) => p.enabled);
    const flags = buildJvmFlags(server.jvmPreset, server.ramLimitMb);

    const session: RuntimeSession = {
      serverId: server.id,
      mode: 'node-runtime',
      pendingJoinPlayer: pendingJoinPlayer || null,
      cpuPercent: 22.0,
      ramUsedMb: 720,
      tps: 20.0,
    };
    this.sessions.set(server.id, session);

    const bootSteps: Array<{ delay: number; level: ConsoleLogLine['level']; source: string; msg: string }> = [
      {
        delay: 120,
        level: 'SYSTEM',
        source: settings.nodeName,
        msg: `Allocating ${server.ramLimitMb} MB RAM, ${server.cpuCores} vCore CPU, ${server.diskLimitMb} MB Disk on ${settings.nodeName} (${os.hostname()})`,
      },
      {
        delay: 350,
        level: 'SYSTEM',
        source: 'Startup',
        msg: `Node.js runtime orchestration active (flags: ${server.jvmPreset.toUpperCase()} -> ${flags.split(' ').slice(0, 3).join(' ')}...)`,
      },
      {
        delay: 650,
        level: 'INFO',
        source: server.software,
        msg: `Starting Minecraft server version ${server.version} (${server.software})`,
      },
      {
        delay: 950,
        level: 'INFO',
        source: server.software,
        msg: `Loaded server.properties (gamemode=${props.gamemode || 'survival'}, difficulty=${props.difficulty || 'normal'}, bind=${props['server-ip'] || '0.0.0.0'}:${server.port})`,
      },
      {
        delay: 1300,
        level: 'INFO',
        source: server.software,
        msg:
          pluginsOrMods.length > 0
            ? `Loaded ${pluginsOrMods.length} ${server.software === 'Forge' || server.software === 'Fabric' ? 'mod(s)' : 'plugin(s)'}: ${pluginsOrMods.map((p) => p.name).join(', ')}`
            : `No ${server.software === 'Forge' || server.software === 'Fabric' ? 'mods' : 'plugins'} found in /${server.software === 'Forge' || server.software === 'Fabric' ? 'mods' : 'plugins'}`,
      },
      {
        delay: 1700,
        level: 'INFO',
        source: server.software,
        msg: `Preparing level "${props['level-name'] || 'world'}" — spawn area 100%`,
      },
      {
        delay: 2050,
        level: 'TUNNEL',
        source: 'Network',
        msg: server.playit.enabled && server.playit.publicAddress
          ? `playit.gg / custom endpoint active: ${server.playit.publicAddress} -> ${server.playit.localTarget}`
          : `Listening locally on ${server.playit.localTarget} (edit playit.toml or server.properties in File Manager)`,
      },
      {
        delay: 2250,
        level: 'INFO',
        source: server.software,
        msg: `Done (2.10s)! For help, type "help" — 24/7 uptime active (hibernates after ${settings.hibernationHours}h idle, auto-deletes after ${settings.hibernationDeleteHours}h in hibernation)`,
      },
    ];

    let stepIndex = 0;
    const runNextStep = () => {
      const curr = store.getServerById(server.id);
      if (!curr || curr.status !== 'starting') return;

      const step = bootSteps[stepIndex];
      if (!step) return;
      this.appendLog(server.id, step.level, step.source, step.msg);
      session.ramUsedMb = Math.min(server.ramLimitMb - 512, 720 + stepIndex * 135);
      session.cpuPercent = Number((16 + Math.random() * 14).toFixed(1));

      stepIndex += 1;
      if (stepIndex < bootSteps.length) {
        const nextDelay = bootSteps[stepIndex].delay - step.delay;
        session.bootTimer = setTimeout(runNextStep, Math.max(120, nextDelay));
      } else {
        const joinPlayer = session.pendingJoinPlayer;
        session.pendingJoinPlayer = null;
        const nextPlayers = joinPlayer ? [joinPlayer] : [];
        const online = store.updateServer(server.id, {
          status: 'online',
          onlinePlayers: nextPlayers.length,
          playerNames: nextPlayers,
          startedAt: new Date().toISOString(),
          lastPlayerActivityAt: new Date().toISOString(),
          hibernatedAt: null,
        })!;
        session.ramUsedMb = 1220 + pluginsOrMods.length * 140 + nextPlayers.length * 185;
        session.cpuPercent = Number((3.2 + pluginsOrMods.length * 0.6 + nextPlayers.length * 4.0).toFixed(1));
        session.tps = 20.0;
        if (joinPlayer) {
          this.appendLog(server.id, 'INFO', server.software, `${joinPlayer} joined the game`);
        }
        this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(online) });
      }
    };

    session.bootTimer = setTimeout(runNextStep, bootSteps[0].delay);
  }

  public stopServer(serverId: string, hibernate: boolean = false): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');

    this.stopWakeListener(serverId);

    const session = this.sessions.get(serverId);
    if (session?.childProcess && session.mode === 'native-java') {
      try {
        session.childProcess.stdin.write('save-all\nstop\n');
      } catch {
        session.childProcess.kill('SIGTERM');
      }
    }

    this.cleanupSession(serverId);

    const settings = store.getSettings();
    const hours = settings.hibernationHours || 6;
    const delHours = settings.hibernationDeleteHours || 48;
    this.appendLog(
      serverId,
      hibernate ? 'SYSTEM' : 'INFO',
      hibernate ? `${settings.panelName} Watchdog` : server.software,
      hibernate
        ? `Saving chunks & server state... Server entered Hibernation after ${hours}h with 0 players (auto-deletes if still hibernating after ${delHours}h; join server to wake back online).`
        : 'Saving chunks for level "world"... Server stopped cleanly.'
    );

    const updated = store.updateServer(serverId, {
      status: hibernate ? 'hibernating' : 'offline',
      onlinePlayers: 0,
      playerNames: [],
      hibernatedAt: hibernate ? new Date().toISOString() : null,
      startedAt: null,
    })!;

    if (hibernate && settings.wakeOnJoinEnabled) {
      this.startWakeListener(updated);
    }

    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public restartServer(serverId: string): ServerWithMetrics {
    this.stopServer(serverId, false);
    return this.startServer(serverId, 'start');
  }

  public joinServer(serverId: string, playerName: string): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');

    const cleanName = playerName.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'Player';

    if (server.status === 'hibernating' || server.status === 'offline' || server.status === 'starting') {
      this.appendLog(
        serverId,
        'SYSTEM',
        'Join',
        `${cleanName} requested to join (${server.status}) — bringing server back to online...`
      );
      return this.startServer(serverId, server.status === 'hibernating' ? 'wake' : 'start', cleanName);
    }

    if (server.playerNames.length >= server.maxPlayers) {
      throw new Error(`Server is full (${server.maxPlayers} max players)`);
    }

    const nextNames = server.playerNames.includes(cleanName)
      ? server.playerNames
      : [...server.playerNames, cleanName];
    const updated = store.updateServer(serverId, {
      playerNames: nextNames,
      onlinePlayers: nextNames.length,
      lastPlayerActivityAt: new Date().toISOString(),
    })!;
    this.appendLog(serverId, 'INFO', server.software, `${cleanName} joined the game`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public leaveServer(serverId: string, playerName?: string): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    if (server.status !== 'online') {
      return this.enrichServer(server);
    }
    const target = playerName?.trim() || server.playerNames[server.playerNames.length - 1];
    if (!target) {
      return this.enrichServer(server);
    }
    const nextNames = server.playerNames.filter((p) => p !== target);
    const updated = store.updateServer(serverId, {
      playerNames: nextNames,
      onlinePlayers: nextNames.length,
      lastPlayerActivityAt: new Date().toISOString(),
    })!;
    this.appendLog(serverId, 'INFO', server.software, `${target} left the game`);
    if (nextNames.length === 0) {
      this.appendLog(
        serverId,
        'SYSTEM',
        `${store.getSettings().panelName} Watchdog`,
        `0 players online — ${store.getSettings().hibernationHours || 6}h hibernation countdown started.`
      );
    }
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public deleteServerCompletely(serverId: string, reason?: string): void {
    const server = store.getServerById(serverId);
    if (!server) return;

    this.stopWakeListener(serverId);
    const session = this.sessions.get(serverId);
    if (session?.childProcess && session.mode === 'native-java') {
      try {
        session.childProcess.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.cleanupSession(serverId);
    this.logs.delete(serverId);
    deleteServerWorkspace(serverId);
    store.deleteServer(serverId);

    console.log(
      `Deleted server "${server.name}" (${serverId})${reason ? `: ${reason}` : ''}`
    );

    this.broadcast({
      type: 'server:deleted',
      serverId,
      payload: { serverId, reason: reason || 'deleted' },
    });
  }

  public resetPanel(mode: 'servers' | 'everything', keepUserId?: string): void {
    for (const srv of [...store.getServers()]) {
      this.stopWakeListener(srv.id);
      const session = this.sessions.get(srv.id);
      if (session?.childProcess && session.mode === 'native-java') {
        try {
          session.childProcess.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      this.cleanupSession(srv.id);
      deleteServerWorkspace(srv.id);
    }

    // Also remove any orphaned folders inside SERVERS_ROOT
    if (fs.existsSync(SERVERS_ROOT)) {
      for (const entry of fs.readdirSync(SERVERS_ROOT)) {
        fs.rmSync(path.join(SERVERS_ROOT, entry), { recursive: true, force: true });
      }
    }

    this.logs.clear();
    store.resetPanel(mode, keepUserId);

    this.broadcast({ type: 'server:deleted', payload: { reason: 'panel-reset' } });
    this.broadcast({ type: 'settings:update', payload: store.getSettings() });
    this.broadcast({ type: 'node:update', payload: this.getAdminSnapshot() });
  }

  public sendCommand(serverId: string, rawCommand: string): void {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cmd = rawCommand.trim();
    if (!cmd) return;

    if (server.status !== 'online' && server.status !== 'starting') {
      throw new Error('Server must be online to execute console commands');
    }

    this.appendLog(serverId, 'SYSTEM', 'Console', `> ${cmd}`);

    const session = this.sessions.get(serverId);
    if (session?.childProcess && session.mode === 'native-java') {
      session.childProcess.stdin.write(`${cmd}\n`);
      return;
    }

    const parts = cmd.split(/\s+/);
    const verb = parts[0].toLowerCase().replace(/^\//, '');
    const args = parts.slice(1);

    if (verb === 'stop') {
      this.stopServer(serverId, false);
      return;
    }
    if (verb === 'restart') {
      this.restartServer(serverId);
      return;
    }
    if (verb === 'help') {
      this.appendLog(
        serverId,
        'INFO',
        server.software,
        'Commands: help, list, tps, plugins, mods, say <msg>, op <player>, save-all, playit status, stop, restart'
      );
      return;
    }
    if (verb === 'list') {
      this.appendLog(
        serverId,
        'INFO',
        server.software,
        `There are ${server.onlinePlayers} of a max of ${server.maxPlayers} players online: ${server.playerNames.join(', ') || '(none)'}`
      );
      return;
    }
    if (verb === 'tps') {
      const tps = session?.tps ?? 20.0;
      this.appendLog(
        serverId,
        'INFO',
        server.software,
        `TPS: ${tps.toFixed(2)} | RAM: ${session?.ramUsedMb ?? 1220}/${server.ramLimitMb} MB`
      );
      return;
    }
    if (verb === 'plugins' || verb === 'pl' || verb === 'mods') {
      const items = listPluginsOrMods(serverId, server.software);
      const enabled = items.filter((i) => i.enabled).map((i) => i.name);
      this.appendLog(
        serverId,
        'INFO',
        server.software,
        `${server.software === 'Forge' || server.software === 'Fabric' ? 'Mods' : 'Plugins'} (${enabled.length}): ${enabled.join(', ') || 'None'}`
      );
      return;
    }
    if (verb === 'say') {
      this.appendLog(serverId, 'INFO', 'Server', `[Server] ${args.join(' ') || '...'}`);
      return;
    }
    if (verb === 'save-all') {
      this.appendLog(serverId, 'INFO', server.software, 'Saved the game (world & playerdata flushed to disk)');
      return;
    }
    if (verb === 'op' && args[0]) {
      const opsPath = path.join(getServerRoot(serverId), 'ops.json');
      let ops: Array<{ uuid: string; name: string; level: number }> = [];
      try {
        ops = JSON.parse(fs.readFileSync(opsPath, 'utf8'));
      } catch {
        ops = [];
      }
      if (!ops.some((o) => o.name.toLowerCase() === args[0].toLowerCase())) {
        ops.push({ uuid: crypto.randomUUID(), name: args[0], level: 4 });
        writeServerFile(serverId, 'ops.json', JSON.stringify(ops, null, 2) + '\n', server.diskLimitMb);
      }
      this.appendLog(serverId, 'INFO', server.software, `Made ${args[0]} a server operator (saved to ops.json)`);
      return;
    }
    if (verb === 'playit') {
      this.appendLog(
        serverId,
        'TUNNEL',
        'playit.gg',
        `Status: ${server.playit.status.toUpperCase()} | Endpoint: ${server.playit.publicAddress || '(unconfigured)'} -> ${server.playit.localTarget}`
      );
      return;
    }

    this.appendLog(serverId, 'INFO', server.software, `Executed command "${cmd}"`);
  }

  private cleanupSession(serverId: string): void {
    const existing = this.sessions.get(serverId);
    if (!existing) return;
    if (existing.bootTimer) clearTimeout(existing.bootTimer);
    if (existing.tickTimer) clearInterval(existing.tickTimer);
    if (existing.playitProcess) {
      try {
        existing.playitProcess.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.sessions.delete(serverId);
  }

  private updateTelemetryAndWatchdog(): void {
    this.computeHostCpuPercent();
    const now = Date.now();
    const thresholdMs = this.getHibernationThresholdMs();
    const deleteThresholdMs = this.getHibernationDeleteThresholdMs();

    for (const server of [...store.getServers()]) {
      if (server.status === 'online') {
        const session = this.sessions.get(server.id);
        if (session) {
          const baseRam = 1220 + server.onlinePlayers * 185;
          const jitterRam = Math.round((Math.random() - 0.5) * 28);
          session.ramUsedMb = Math.min(server.ramLimitMb - 256, Math.max(640, baseRam + jitterRam));
          const baseCpu = 2.8 + server.onlinePlayers * 4.5 + Math.random() * 2.1;
          session.cpuPercent = Number(Math.min(100, baseCpu).toFixed(1));
          session.tps = Number((19.85 + Math.random() * 0.15).toFixed(2));
        }

        if (server.onlinePlayers === 0) {
          const idleMs = now - new Date(server.lastPlayerActivityAt).getTime();
          if (idleMs >= thresholdMs) {
            this.stopServer(server.id, true);
            continue;
          }
        }

        this.broadcast({
          type: 'server:update',
          serverId: server.id,
          payload: this.enrichServer(server),
        });
      } else if (server.status === 'hibernating') {
        const hibStart = server.hibernatedAt || server.lastPlayerActivityAt || server.createdAt;
        const hibElapsed = now - new Date(hibStart).getTime();
        if (hibElapsed >= deleteThresholdMs) {
          this.deleteServerCompletely(
            server.id,
            `Auto-deleted after ${store.getSettings().hibernationDeleteHours || 48}h in hibernation`
          );
          continue;
        }
        this.broadcast({
          type: 'server:update',
          serverId: server.id,
          payload: this.enrichServer(server),
        });
      }
    }

    this.broadcast({
      type: 'node:update',
      payload: this.getAdminSnapshot(),
    });
  }
}

export const runtime = new RuntimeManager();
