import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { ApplicationError, type ApplicationAccess } from '../vendor/application-client/src/protocol.js';
import { parseApplicationKey } from '../vendor/application-client/src/crypto.js';
import { normalizeApplicationUrl } from '../vendor/application-client/src/node/transport.js';
import { digest, withLock } from './lock.js';

export interface AppConfig {
  url: string;
  access: ApplicationAccess;
  offlineReads: boolean;
}

export interface Credentials {
  baseUrl: string;
  applicationKey: string;
  access?: ApplicationAccess;
  offlineReads?: boolean;
}

export function configDirectory(): string {
  const override = process.env.MINTNOTES_CONFIG_DIR;
  if (override) {
    if (!isAbsolute(override)) throw new ApplicationError('INVALID_CONFIG_DIR', 'Use an absolute config directory');
    return override;
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'mintnotes-mcp');
}

export function stateDirectory(): string {
  const override = process.env.MINTNOTES_STATE_DIR;
  if (override) {
    if (!isAbsolute(override)) throw new ApplicationError('INVALID_STATE_DIR', 'Use an absolute state directory');
    return override;
  }
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'MintNotes-MCP');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'MintNotes-MCP');
  return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'mintnotes-mcp');
}

export function configFilePath(dir = configDirectory()): string {
  return join(dir, 'config.json');
}

export function keyFilePath(dir = configDirectory()): string {
  return join(dir, 'application.key');
}

export function parseAccess(value: unknown, fallback?: ApplicationAccess): ApplicationAccess {
  if (value === undefined && fallback !== undefined) return fallback;
  if (value === 'read' || value === 'read-write') return value;
  throw new ApplicationError('INVALID_ACCESS', 'Access must be "read" or "read-write"');
}

function validateKeyFormat(key: string): string {
  const trimmed = key.trim();
  const { seed } = parseApplicationKey(trimmed);
  seed.fill(0);
  return trimmed;
}

async function readStoredConfig(dir: string): Promise<AppConfig> {
  const raw = await readFile(configFilePath(dir), 'utf8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || typeof parsed.url !== 'string') {
    throw new ApplicationError('INVALID_CONFIG', 'config.json must include a valid "url"');
  }
  if (parsed.offlineReads !== undefined && typeof parsed.offlineReads !== 'boolean') {
    throw new ApplicationError('INVALID_CONFIG', 'config.json "offlineReads" must be a boolean');
  }
  return {
    url: normalizeApplicationUrl(parsed.url),
    access: parseAccess(parsed.access, 'read-write'),
    offlineReads: Boolean(parsed.offlineReads)
  };
}

async function readStoredKey(dir: string): Promise<string> {
  const file = keyFilePath(dir);
  if (process.platform === 'win32') {
    const raw = await readFile(file, 'utf8');
    return validateKeyFormat(raw);
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await open(file, flags);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ELOOP') {
      throw new ApplicationError('INSECURE_KEY_PERMISSIONS', `Refusing to read symlinked key file ${file}`);
    }
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0) {
      throw new ApplicationError('INSECURE_KEY_PERMISSIONS', `Set ${file} permissions to 0600`);
    }
    const raw = await handle.readFile('utf8');
    return validateKeyFormat(raw);
  } finally {
    await handle.close();
  }
}

export async function loadCredentials(configDir = configDirectory()): Promise<Credentials> {
  const { MINTNOTES_URL: url, MINTNOTES_APPLICATION_KEY: key, MINTNOTES_ACCESS: envAccess } = process.env;
  if (url !== undefined || key !== undefined) {
    if (!url || !key) throw new ApplicationError('ENV_PAIR_REQUIRED', 'Both MINTNOTES_URL and MINTNOTES_APPLICATION_KEY are required');
    return {
      baseUrl: normalizeApplicationUrl(url),
      applicationKey: validateKeyFormat(key),
      access: envAccess ? parseAccess(envAccess) : undefined
    };
  }
  try {
    const [config, applicationKey] = await Promise.all([readStoredConfig(configDir), readStoredKey(configDir)]);
    return {
      baseUrl: config.url,
      applicationKey,
      access: config.access,
      offlineReads: config.offlineReads
    };
  } catch (error) {
    if (error instanceof ApplicationError && ['INSECURE_KEY_PERMISSIONS', 'INVALID_CONFIG', 'INVALID_ACCESS', 'INVALID_SERVER_URL', 'INVALID_APPLICATION_KEY'].includes(error.code)) {
      throw error;
    }
    throw new ApplicationError('CONFIG_UNAVAILABLE', `Check ${configFilePath(configDir)} and ${keyFilePath(configDir)}`);
  }
}

async function writeAtomic(file: string, content: string, mode: number): Promise<void> {
  const temp = file + '.' + randomUUID();
  try {
    await writeFile(temp, content, { flag: 'wx', mode });
    if (process.platform !== 'win32') await chmod(temp, mode);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function saveConfig(
  stateRoot: string,
  configDir: string,
  config: AppConfig,
  applicationKey: string,
  signal: AbortSignal
): Promise<void> {
  const normalizedUrl = normalizeApplicationUrl(config.url);
  const access = parseAccess(config.access);
  const cleanKey = validateKeyFormat(applicationKey);
  await withLock(stateRoot, digest('config', configDir), signal, async () => {
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') await chmod(configDir, 0o700);
    await writeAtomic(keyFilePath(configDir), cleanKey + '\n', 0o600);
    const body = JSON.stringify({ url: normalizedUrl, access, offlineReads: Boolean(config.offlineReads) }, null, 2) + '\n';
    await writeAtomic(configFilePath(configDir), body, 0o600);
  });
}

export interface PromptSession {
  question(prompt: string): Promise<string>;
  secret(prompt: string): Promise<string>;
  close(): void;
}

export function createPromptSession(): PromptSession {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new ApplicationError('TTY_REQUIRED', 'Interactive setup requires a terminal');
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stderr.write(chunk);
      callback();
    }
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  terminal.once('SIGINT', abort);
  terminal.once('close', abort);
  const interrupted = new Promise<never>((_resolve, reject) => {
    cancel.signal.addEventListener('abort', () => reject(cancel.signal.reason), { once: true });
  });
  return {
    async question(prompt: string) {
      muted = false;
      return Promise.race([terminal.question(prompt), interrupted]);
    },
    async secret(prompt: string) {
      process.stderr.write(prompt);
      muted = true;
      try {
        return await Promise.race([terminal.question(''), interrupted]);
      } finally {
        muted = false;
        process.stderr.write('\n');
      }
    },
    close() {
      terminal.close();
      output.end();
    }
  };
}

export async function promptConfigure(defaults: { url?: string; access?: ApplicationAccess } = {}): Promise<{ url: string; access: ApplicationAccess; applicationKey: string }> {
  const session = createPromptSession();
  try {
    const rawUrl = defaults.url ?? await session.question('Mint Notes server URL: ');
    const url = normalizeApplicationUrl(rawUrl.trim());
    const access = defaults.access ?? parseAccess((await session.question('Access (read/read-write) [read-write]: ')).trim() || 'read-write');
    const applicationKey = validateKeyFormat(await session.secret('Application key (hidden): '));
    return { url, access, applicationKey };
  } finally {
    session.close();
  }
}
