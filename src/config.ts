import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { ApplicationError } from '../vendor/application-client/src/protocol.js';
import { parseApplicationKey } from '../vendor/application-client/src/crypto.js';
import { normalizeApplicationUrl } from '../vendor/application-client/src/node/transport.js';
import { digest, withLock } from './lock.js';

export interface Credentials { baseUrl: string; applicationKey: string }
export function stateDirectory(): string {
  const override = process.env.MINTNOTES_STATE_DIR;
  if (override) {
    if (!isAbsolute(override)) throw new ApplicationError('INVALID_STATE_DIR', 'Use an absolute state directory');
    return override;
  }
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'MintNotes-MCP');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'MintNotes-MCP');
  return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'mint-notes-mcp');
}

function profileFile(root: string, profile: string) {
  return join(root, 'profiles', digest(profile) + '.json');
}
function reference(profile: string, { baseUrl, applicationKey }: Credentials) {
  const { connectionId, seed } = parseApplicationKey(applicationKey);
  seed.fill(0);
  return digest(profile, baseUrl, connectionId);
}
async function keyringEntry(ref: string) {
  const { AsyncEntry } = await import('@napi-rs/keyring').catch(() => { throw new ApplicationError('KEYRING_UNAVAILABLE', 'Credential store unavailable'); });
  return new AsyncEntry('MintNotes-MCP', ref, { linux: { store: 'secret-service' } });
}
async function readProfile(root: string, profile: string) {
  const text = await readFile(profileFile(root, profile), 'utf8');
  const { baseUrl, credentialRef } = JSON.parse(text);
  if (typeof baseUrl !== 'string' || typeof credentialRef !== 'string' || !/^[a-f0-9]{64}$/.test(credentialRef)) throw new Error('Invalid profile');
  return { baseUrl: normalizeApplicationUrl(baseUrl), credentialRef };
}
export async function loadCredentials(root: string, profile?: string): Promise<Credentials> {
  if (profile === undefined) {
    const { MINTNOTES_URL: url, MINTNOTES_APPLICATION_KEY: key } = process.env;
    if (!url || !key) throw new ApplicationError('ENV_PAIR_REQUIRED', 'Both credential variables are required');
    return { baseUrl: normalizeApplicationUrl(url), applicationKey: key.trim() };
  }
  try {
    const { baseUrl, credentialRef } = await readProfile(root, profile);
    const key = await (await keyringEntry(credentialRef)).getPassword();
    if (!key || reference(profile, { baseUrl, applicationKey: key }) !== credentialRef) throw new Error('Credential mismatch');
    return { baseUrl, applicationKey: key };
  } catch {
    throw new ApplicationError('PROFILE_UNAVAILABLE', 'Check the saved profile and unlock the credential store');
  }
}

export async function saveProfile(root: string, profile: string, credentials: Credentials, signal: AbortSignal) {
  await withLock(root, digest('profile', profile), signal, async () => {
    await mkdir(join(root, 'profiles'), { recursive: true, mode: 0o700 });
    const old = await readProfile(root, profile).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const credentialRef = reference(profile, credentials);
    const file = profileFile(root, profile);
    const temp = file + '.' + randomUUID();
    const entry = await keyringEntry(credentialRef);
    try {
      await writeFile(temp, JSON.stringify({ baseUrl: credentials.baseUrl, credentialRef }) + '\n', { flag: 'wx', mode: 0o600 });
      await entry.setPassword(credentials.applicationKey);
      try { await rename(temp, file); }
      catch (error) {
        if (old?.credentialRef !== credentialRef) await entry.deletePassword();
        throw error;
      }
    } finally { await rm(temp, { force: true }); }
    if (old && old.credentialRef !== credentialRef) await (await keyringEntry(old.credentialRef)).deletePassword();
  });
}

export async function promptCredentials(): Promise<Credentials> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new ApplicationError('TTY_REQUIRED', 'Configure requires a terminal');
  let muted = false;
  const output = new Writable({ write(chunk, _encoding, callback) {
    if (!muted) process.stderr.write(chunk);
    callback();
  } });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  terminal.once('SIGINT', abort);
  terminal.once('close', abort);
  const interrupted = new Promise<never>((_resolve, reject) => {
    cancel.signal.addEventListener('abort', () => reject(cancel.signal.reason), { once: true });
  });
  try {
    const url = await Promise.race([terminal.question('Mint Notes server URL: '), interrupted]);
    const baseUrl = normalizeApplicationUrl(url.trim());
    process.stderr.write('Application key (hidden): ');
    muted = true;
    const key = await Promise.race([terminal.question(''), interrupted]);
    return { baseUrl, applicationKey: key.trim() };
  } finally {
    terminal.close();
    output.end();
    if (muted) process.stderr.write('\n');
  }
}
