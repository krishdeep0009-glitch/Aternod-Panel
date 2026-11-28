import fs from 'fs';
import path from 'path';
import type {
  BackupEntry,
  FileEntry,
  JvmPreset,
  PluginEntry,
  ServerRecord,
  ServerSoftware,
} from '../shared/types.ts';
import { resolveConfinedPath } from './security.ts';
import { SERVERS_ROOT, store } from './store.ts';

export function getServerRoot(serverId: string): string {
  return resolveConfinedPath(SERVERS_ROOT, serverId);
}

export function buildJvmFlags(preset: JvmPreset, ramMb: number): string {
  const heapMb = Math.max(1024, ramMb - 512);
  if (preset === 'zgc') {
    return [
      `-Xms${heapMb}M`,
      `-Xmx${heapMb}M`,
      '-XX:+UseZGC',
      '-XX:+ZGenerational',
      '-XX:+AlwaysPreTouch',
      '-XX:ActiveProcessorCount=2',
      '-Dusing.aikars.flags=https://mcflags.emc.gs',
    ].join(' ');
  }
  if (preset === 'balanced') {
    return [
      '-Xms2048M',
      `-Xmx${heapMb}M`,
      '-XX:+UseG1GC',
      '-XX:MaxGCPauseMillis=100',
      '-XX:ActiveProcessorCount=2',
    ].join(' ');
  }
  return [
    `-Xms${heapMb}M`,
    `-Xmx${heapMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-XX:ActiveProcessorCount=2',
    '-Dusing.aikars.flags=https://mcflags.emc.gs',
  ].join(' ');
}

export function buildDefaultProperties(server: ServerRecord): Record<string, string> {
  const panelName = store.getSettings().panelName || 'AetherNode';
  return {
    'server-port': String(server.port),
    'server-ip': server.playit.customIp || '0.0.0.0',
    motd: `\\u00A7b${server.name} \\u00A77| \\u00A7f${panelName} (${server.software} ${server.version})`,
    gamemode: 'survival',
    difficulty: 'normal',
    'max-players': String(server.maxPlayers),
    pvp: 'true',
    'online-mode': 'true',
    'white-list': 'false',
    'enforce-whitelist': 'false',
    'view-distance': '8',
    'simulation-distance': '6',
    'level-name': 'world',
    'level-seed': '',
    'level-type': 'minecraft:normal',
    'spawn-protection': '16',
    'allow-nether': 'true',
    'allow-flight': 'false',
    'enable-command-block': 'false',
    'network-compression-threshold': '256',
    'sync-chunk-writes': 'true',
    'max-tick-time': '60000',
    'enable-status': 'true',
    hardcore: 'false',
  };
}

export function serializeProperties(props: Record<string, string>, headerComment?: string): string {
  const panelName = store.getSettings().panelName || 'AetherNode';
  const lines: string[] = [
    headerComment || '#Minecraft server properties',
    `#Managed by ${panelName} (${new Date().toISOString()})`,
  ];
  for (const [k, v] of Object.entries(props)) {
    lines.push(`${k}=${v}`);
  }
  return lines.join('\n') + '\n';
}

export function parsePropertiesText(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

export function buildPlayitToml(server: ServerRecord): string {
  const panelName = store.getSettings().panelName || 'AetherNode';
  return [
    `# playit.gg Tunnel Configuration (${panelName})`,
    `# Public Endpoint: ${server.playit.publicAddress || '(not configured)'}`,
    `# Custom Bind IP : ${server.playit.customIp || '127.0.0.1'}`,
    '',
    `secret_key = "${server.playit.claimCode || ''}"`,
    '',
    '[[tunnels]]',
    `name = "${server.name.replace(/"/g, '')}"`,
    `tunnel_id = "${server.playit.tunnelId || ''}"`,
    'tunnel_type = "minecraft-java"',
    `port_type = "${server.playit.protocol}"`,
    `local_ip = "${server.playit.customIp || '127.0.0.1'}"`,
    `local_port = ${server.port}`,
    `enabled = ${server.playit.enabled ? 'true' : 'false'}`,
    '',
  ].join('\n');
}

export function isModLoaderSoftware(software: ServerSoftware): boolean {
  return software === 'Forge' || software === 'Fabric';
}

export function getPluginOrModFolder(software: ServerSoftware): 'mods' | 'plugins' {
  return isModLoaderSoftware(software) ? 'mods' : 'plugins';
}

export function provisionServerWorkspace(server: ServerRecord): void {
  const root = getServerRoot(server.id);
  const dirs = [
    root,
    path.join(root, 'config'),
    path.join(root, 'world'),
    path.join(root, 'world', 'region'),
    path.join(root, 'logs'),
    path.join(root, 'backups'),
    path.join(root, getPluginOrModFolder(server.software)),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(
    path.join(root, 'eula.txt'),
    `#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#${new Date().toISOString()}\neula=true\n`,
    'utf8'
  );

  const props = buildDefaultProperties(server);
  fs.writeFileSync(path.join(root, 'server.properties'), serializeProperties(props), 'utf8');

  fs.writeFileSync(path.join(root, 'ops.json'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(root, 'whitelist.json'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(root, 'banned-players.json'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(root, 'playit.toml'), buildPlayitToml(server), 'utf8');

  const flags = buildJvmFlags(server.jvmPreset, server.ramLimitMb);
  const jarName = `${server.software.toLowerCase()}-${server.version}.jar`;
  fs.writeFileSync(
    path.join(root, 'start.sh'),
    `#!/usr/bin/env bash\n# Auto-generated startup script for ${server.name}\njava ${flags} -jar ${jarName} nogui\n`,
    'utf8'
  );

  if (server.software === 'Paper' || server.software === 'Purpur' || server.software === 'Spigot') {
    fs.writeFileSync(
      path.join(root, 'bukkit.yml'),
      `settings:\n  allow-end: true\n  warn-on-overload: true\n  connection-throttle: 4000\nspawn-limits:\n  monsters: 50\n  animals: 8\n  water-animals: 5\n  ambient: 5\nticks-per:\n  animal-spawns: 400\n  monster-spawns: 2\n  autosave: 6000\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'spigot.yml'),
      `settings:\n  save-user-cache-on-stop-only: true\n  bungeecord: false\nworld-settings:\n  default:\n    mob-spawn-range: 6\n    entity-activation-range:\n      animals: 24\n      monsters: 24\n      raiders: 48\n      misc: 12\n    merge-radius:\n      item: 3.5\n      exp: 5.0\n    hopper-transfer: 8\n    hopper-check: 3\n`,
      'utf8'
    );
  }

  if (server.software === 'Paper' || server.software === 'Purpur') {
    fs.writeFileSync(
      path.join(root, 'config', 'paper-global.yml'),
      `# Paper Global Configuration\n_version: 29\nchunk-loading-basic:\n  player-max-chunk-generate-rate: -1.0\n  player-max-chunk-load-rate: 100.0\n  player-max-chunk-send-rate: 75.0\npacket-limiter:\n  all-packets:\n    action: KICK\n    interval: 7.0\n    max-packet-rate: 500.0\nproxies:\n  velocity:\n    enabled: false\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'config', 'paper-world-defaults.yml'),
      `_version: 31\nanticheat:\n  anti-xray:\n    enabled: true\n    engine-mode: 1\nchunks:\n  auto-save-interval: default\n  max-auto-save-chunks-per-tick: 8\n  prevent-moving-into-unloaded-chunks: true\nentities:\n  spawning:\n    per-player-mob-spawns: true\n`,
      'utf8'
    );
  }

  if (server.software === 'Purpur') {
    fs.writeFileSync(
      path.join(root, 'purpur.yml'),
      `# Purpur Server Configuration\nverbose: false\nconfig-version: 34\nsettings:\n  lagging-threshold: 19.0\n  use-alternate-keepalive: true\n  tps-catchup: true\nworld-settings:\n  default:\n    gameplay-mechanics:\n      entity-lifespan: 0\n`,
      'utf8'
    );
  }

  if (server.software === 'Forge') {
    fs.writeFileSync(
      path.join(root, 'config', 'fml.toml'),
      `# Forge Mod Loader Configuration\nmaxThreads = 2\nversionCheck = true\ndefaultConfigPath = "defaultconfigs"\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'config', 'forge-common.toml'),
      `[general]\n\tremoveErroringBlockEntities = false\n\tremoveErroringEntities = false\n\tlogCascadingWorldGeneration = false\n`,
      'utf8'
    );
  }

  if (server.software === 'Fabric') {
    fs.writeFileSync(
      path.join(root, 'config', 'fabric-loader.properties'),
      `# Fabric Loader Configuration\n# Add Fabric API & mods inside /mods\n`,
      'utf8'
    );
  }

  fs.writeFileSync(
    path.join(root, 'world', 'level.dat.json'),
    JSON.stringify(
      {
        levelName: 'world',
        software: server.software,
        version: server.version,
        createdAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );
}

export function deleteServerWorkspace(serverId: string): void {
  const root = getServerRoot(serverId);
  if (fs.existsSync(root)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export function calculateDirectoryBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += calculateDirectoryBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

export function getDiskUsedMb(serverId: string): number {
  const bytes = calculateDirectoryBytes(getServerRoot(serverId));
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

export function listDirectory(serverId: string, relDir: string = ''): FileEntry[] {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relDir);
  if (!fs.existsSync(target)) {
    return [];
  }
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) {
    throw new Error('Target path is not a directory');
  }
  const entries = fs.readdirSync(target, { withFileTypes: true });
  const items: FileEntry[] = entries.map((entry) => {
    const full = path.join(target, entry.name);
    const entryStat = fs.statSync(full);
    const relPath = path.relative(root, full).replace(/\\/g, '/');
    return {
      name: entry.name,
      path: relPath,
      isDirectory: entry.isDirectory(),
      sizeBytes: entry.isDirectory() ? 0 : entryStat.size,
      modifiedAt: entryStat.mtime.toISOString(),
      extension: entry.isDirectory() ? '' : path.extname(entry.name).toLowerCase(),
    };
  });

  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return items;
}

export function readServerFile(serverId: string, relPath: string): { content: string; sizeBytes: number } {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    throw new Error('File not found');
  }
  const stat = fs.statSync(target);
  if (stat.size > 2 * 1024 * 1024) {
    throw new Error('Binary or large file (>2 MB) cannot be opened in the text editor');
  }
  return {
    content: fs.readFileSync(target, 'utf8'),
    sizeBytes: stat.size,
  };
}

export function writeServerFile(
  serverId: string,
  relPath: string,
  content: string,
  diskLimitMb: number
): void {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  const existingBytes = fs.existsSync(target) && fs.statSync(target).isFile() ? fs.statSync(target).size : 0;
  const nextBytes = Buffer.byteLength(content, 'utf8');
  const currentTotalBytes = calculateDirectoryBytes(root);
  const projectedMb = (currentTotalBytes - existingBytes + nextBytes) / (1024 * 1024);

  if (projectedMb > diskLimitMb) {
    throw new Error(`Disk quota exceeded (${projectedMb.toFixed(1)} MB / ${diskLimitMb} MB limit)`);
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

export function createServerDirectory(serverId: string, relPath: string): void {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  fs.mkdirSync(target, { recursive: true });
}

export function renameServerEntry(serverId: string, oldRel: string, newRel: string): void {
  const root = getServerRoot(serverId);
  const src = resolveConfinedPath(root, oldRel);
  const dst = resolveConfinedPath(root, newRel);
  if (src === root || dst === root) {
    throw new Error('Cannot rename server root directory');
  }
  if (!fs.existsSync(src)) {
    throw new Error('Source path does not exist');
  }
  if (fs.existsSync(dst)) {
    throw new Error('Destination path already exists');
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.renameSync(src, dst);
}

export function deleteServerEntry(serverId: string, relPath: string): void {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  if (target === root) {
    throw new Error('Cannot delete server root directory');
  }
  if (!fs.existsSync(target)) {
    throw new Error('Path not found');
  }
  fs.rmSync(target, { recursive: true, force: true });
}

export function readServerPropertiesMap(serverId: string): Record<string, string> {
  const root = getServerRoot(serverId);
  const propPath = path.join(root, 'server.properties');
  if (!fs.existsSync(propPath)) return {};
  return parsePropertiesText(fs.readFileSync(propPath, 'utf8'));
}

export function writeServerPropertiesMap(
  server: ServerRecord,
  updates: Record<string, string>
): Record<string, string> {
  const current = readServerPropertiesMap(server.id);
  const merged: Record<string, string> = { ...current };
  for (const [key, value] of Object.entries(updates)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    if (cleanKey === 'server-port') {
      merged['server-port'] = String(server.port);
    } else {
      merged[cleanKey] = String(value);
    }
  }
  merged['server-port'] = String(server.port);
  writeServerFile(server.id, 'server.properties', serializeProperties(merged), server.diskLimitMb);
  return merged;
}

export function listPluginsOrMods(serverId: string, software: ServerSoftware): PluginEntry[] {
  const root = getServerRoot(serverId);
  const folder = getPluginOrModFolder(software);
  const kind: 'plugin' | 'mod' = isModLoaderSoftware(software) ? 'mod' : 'plugin';
  const dir = path.join(root, folder);
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: PluginEntry[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const isEnabled = entry.name.endsWith('.jar');
    const isDisabled = entry.name.endsWith('.jar.disabled');
    if (!isEnabled && !isDisabled) continue;
    const stat = fs.statSync(path.join(dir, entry.name));
    const displayName = entry.name
      .replace(/\.jar\.disabled$/, '')
      .replace(/\.jar$/, '');
    results.push({
      name: displayName,
      fileName: entry.name,
      enabled: isEnabled,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      kind,
    });
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export function writeDownloadedPackageBuffer(
  server: ServerRecord,
  folder: 'plugins' | 'mods',
  rawFileName: string,
  buffer: Buffer
): string {
  const root = getServerRoot(server.id);
  const safeName = path.basename(rawFileName).replace(/[^a-zA-Z0-9._+-]/g, '_');
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Modrinth package file must be a .jar archive');
  }
  const destFile = resolveConfinedPath(root, path.posix.join(folder, safeName));
  const existingBytes =
    fs.existsSync(destFile) && fs.statSync(destFile).isFile() ? fs.statSync(destFile).size : 0;
  const currentBytes = calculateDirectoryBytes(root);
  const projectedMb = (currentBytes - existingBytes + buffer.length) / (1024 * 1024);
  if (projectedMb > server.diskLimitMb) {
    throw new Error(`Disk quota exceeded (${projectedMb.toFixed(1)} MB / ${server.diskLimitMb} MB limit)`);
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, buffer);
  return safeName;
}

export function togglePluginOrMod(
  serverId: string,
  software: ServerSoftware,
  fileName: string
): PluginEntry[] {
  const root = getServerRoot(serverId);
  const folder = getPluginOrModFolder(software);
  const target = resolveConfinedPath(root, path.posix.join(folder, path.basename(fileName)));
  if (!fs.existsSync(target)) {
    throw new Error('Plugin or mod file not found');
  }
  let nextName: string;
  if (target.endsWith('.jar')) {
    nextName = `${target}.disabled`;
  } else if (target.endsWith('.jar.disabled')) {
    nextName = target.slice(0, -'.disabled'.length);
  } else {
    throw new Error('Only .jar files can be toggled');
  }
  fs.renameSync(target, nextName);
  return listPluginsOrMods(serverId, software);
}

export function applyOptimizationPreset(
  server: ServerRecord,
  preset: JvmPreset,
  antiLagTuning: boolean
): { flags: string; updatedFiles: string[] } {
  const root = getServerRoot(server.id);
  const flags = buildJvmFlags(preset, server.ramLimitMb);
  const jarName = `${server.software.toLowerCase()}-${server.version}.jar`;
  writeServerFile(
    server.id,
    'start.sh',
    `#!/usr/bin/env bash\n# Optimized (${preset.toUpperCase()}) startup script for ${server.name}\njava ${flags} -jar ${jarName} nogui\n`,
    server.diskLimitMb
  );
  const updatedFiles = ['start.sh'];

  if (antiLagTuning) {
    writeServerPropertiesMap(server, {
      'view-distance': '7',
      'simulation-distance': '5',
      'network-compression-threshold': '256',
      'sync-chunk-writes': 'false',
    });
    updatedFiles.push('server.properties');

    if (server.software === 'Paper' || server.software === 'Purpur' || server.software === 'Spigot') {
      const spigotPath = path.join(root, 'spigot.yml');
      if (fs.existsSync(spigotPath)) {
        writeServerFile(
          server.id,
          'spigot.yml',
          `settings:\n  save-user-cache-on-stop-only: true\n  bungeecord: false\nworld-settings:\n  default:\n    mob-spawn-range: 5\n    entity-activation-range:\n      animals: 16\n      monsters: 20\n      raiders: 32\n      misc: 8\n    merge-radius:\n      item: 4.0\n      exp: 6.0\n    hopper-transfer: 8\n    hopper-check: 4\n`,
          server.diskLimitMb
        );
        updatedFiles.push('spigot.yml');
      }
    }
  }

  return { flags, updatedFiles };
}

export function listBackups(serverId: string): BackupEntry[] {
  const root = getServerRoot(serverId);
  const backupsDir = path.join(root, 'backups');
  if (!fs.existsSync(backupsDir)) return [];
  const dirs = fs.readdirSync(backupsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  return dirs
    .map((d) => {
      const full = path.join(backupsDir, d.name);
      const stat = fs.statSync(full);
      const bytes = calculateDirectoryBytes(full);
      return {
        id: d.name,
        name: d.name.replace(/^\d+_/, '').replace(/-/g, ' '),
        createdAt: stat.mtime.toISOString(),
        sizeMb: Number((bytes / (1024 * 1024)).toFixed(2)),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createBackup(server: ServerRecord, label: string): BackupEntry {
  const root = getServerRoot(server.id);
  const cleanLabel =
    (label || 'snapshot')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'snapshot';
  const id = `${Date.now()}_${cleanLabel}`;
  const backupDir = resolveConfinedPath(root, `backups/${id}`);

  const itemsToCopy = [
    'server.properties',
    'eula.txt',
    'ops.json',
    'whitelist.json',
    'playit.toml',
    'world',
    'config',
  ];
  const currentMb = getDiskUsedMb(server.id);
  if (currentMb + 1 > server.diskLimitMb) {
    throw new Error(`Not enough free disk space within ${server.diskLimitMb} MB quota`);
  }

  fs.mkdirSync(backupDir, { recursive: true });
  for (const item of itemsToCopy) {
    const src = path.join(root, item);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(backupDir, item), { recursive: true });
    }
  }

  const sizeMb = Number((calculateDirectoryBytes(backupDir) / (1024 * 1024)).toFixed(2));
  if (getDiskUsedMb(server.id) > server.diskLimitMb) {
    fs.rmSync(backupDir, { recursive: true, force: true });
    throw new Error(`Backup aborted: exceeds ${server.diskLimitMb} MB server disk quota`);
  }

  return {
    id,
    name: cleanLabel.replace(/-/g, ' '),
    createdAt: new Date().toISOString(),
    sizeMb,
  };
}

export function restoreBackup(serverId: string, backupId: string): void {
  const root = getServerRoot(serverId);
  const backupDir = resolveConfinedPath(root, `backups/${path.basename(backupId)}`);
  if (!fs.existsSync(backupDir)) {
    throw new Error('Backup not found');
  }
  const entries = fs.readdirSync(backupDir);
  for (const entry of entries) {
    fs.cpSync(path.join(backupDir, entry), path.join(root, entry), { recursive: true, force: true });
  }
}

export function deleteBackup(serverId: string, backupId: string): void {
  const root = getServerRoot(serverId);
  const backupDir = resolveConfinedPath(root, `backups/${path.basename(backupId)}`);
  if (!fs.existsSync(backupDir)) {
    throw new Error('Backup not found');
  }
  fs.rmSync(backupDir, { recursive: true, force: true });
}
