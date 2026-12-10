import * as nodeCrypto from 'node:crypto';
import { hostname } from 'node:os';
import { ApplicationError, type ApplicationAccess } from '../vendor/application-client/src/protocol.js';
import { b64, createApplicationCredential, deriveSubkey, fromB64, open } from '../vendor/application-client/src/crypto.js';
import { normalizeApplicationUrl } from '../vendor/application-client/src/node/transport.js';
import { createPromptSession, parseAccess } from './config.js';

const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,47}$/;

interface KdfParams {
  algorithm: string;
  opsLimit: number;
  memLimit: number;
  version: number;
}

interface AuthParametersResponse {
  kdfSalt: string;
  kdfParams: KdfParams;
  envelopeBinding?: { version?: unknown; context?: unknown };
}

interface LoginResponse {
  user: { id: string; username: string };
  wrappedVaultKey: string;
  wrappedVaultNonce: string;
  sessionId: string;
  endpoint?: { id?: string };
}

type Argon2Fn = (
  algorithm: 'argon2d' | 'argon2i' | 'argon2id',
  parameters: {
    message: string | Uint8Array;
    nonce: Uint8Array;
    passes: number;
    parallelism: number;
    memory: number;
    tagLength: number;
  },
  callback: (err: Error | null, derivedKey: Buffer) => void
) => void;

function deriveRootArgon2id(password: string, salt: Uint8Array, params: KdfParams): Promise<Uint8Array> {
  if (params.algorithm !== 'argon2id' || !Number.isInteger(params.opsLimit) || params.opsLimit <= 0
    || !Number.isInteger(params.memLimit) || params.memLimit < 1024) {
    throw new ApplicationError('UNSUPPORTED_KDF', 'Server returned unsupported KDF parameters');
  }
  const argon2 = (nodeCrypto as unknown as { argon2?: Argon2Fn }).argon2;
  if (typeof argon2 !== 'function') {
    throw new ApplicationError('ARGON2_UNAVAILABLE', 'Node.js runtime does not support native argon2');
  }
  return new Promise((resolve, reject) => {
    argon2('argon2id', {
      message: password,
      nonce: salt,
      passes: params.opsLimit,
      parallelism: 1,
      memory: Math.floor(params.memLimit / 1024),
      tagLength: 32
    }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(new Uint8Array(derivedKey.buffer, derivedKey.byteOffset, derivedKey.byteLength));
    });
  });
}

function envelopeAad(binding: { version?: unknown; context?: unknown } | undefined, username: string): string {
  if (binding?.version === 2 && typeof binding.context === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(binding.context)) {
    return `webmd:vault-envelope:v2:${binding.context}`;
  }
  if (binding?.version === 1 && typeof binding.context === 'string') {
    return `webmd:vault-envelope:v1:${binding.context.toLowerCase()}`;
  }
  return `webmd:vault-envelope:v1:${username.toLowerCase()}`;
}

function defaultConnectionName(): string {
  const host = hostname().trim();
  const base = host ? `mintnotes-mcp (${host})` : 'mintnotes-mcp';
  return base.slice(0, 80);
}

function normalizeUsername(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (!usernamePattern.test(value)) {
    throw new ApplicationError('INVALID_USERNAME', 'Invalid Mint Notes username');
  }
  return value;
}

function normalizeConnectionName(raw?: string): string {
  const value = (raw ?? defaultConnectionName()).trim();
  if (!value || value.length > 80) {
    throw new ApplicationError('INVALID_CONNECTION_NAME', 'Connection name must be 1 to 80 characters');
  }
  return value;
}

async function serverFetch(origin: string, path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const signals = [AbortSignal.timeout(15_000)];
  if (signal) signals.push(signal);
  try {
    return await fetch(`${origin}${path}`, {
      ...init,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any(signals)
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw new ApplicationError('CANCELLED', 'Request cancelled');
    }
    throw new ApplicationError('NETWORK_UNAVAILABLE', 'The Mint Notes server is unavailable');
  }
}

async function parseError(response: Response, fallbackCode: string, fallbackMessage: string): Promise<ApplicationError> {
  const data = await response.json().catch(() => ({})) as { code?: unknown; error?: unknown };
  const code = typeof data.code === 'string' && data.code ? data.code : fallbackCode;
  const message = typeof data.error === 'string' && data.error ? data.error : fallbackMessage;
  return new ApplicationError(code, message, response.status);
}

export interface LoginOptions {
  url: string;
  username: string;
  password: string;
  access: ApplicationAccess;
  name?: string;
  signal?: AbortSignal;
}

export interface LoginResult {
  url: string;
  access: ApplicationAccess;
  applicationKey: string;
  connectionId: string;
  connectionName: string;
}

export async function loginAndCreateKey(options: LoginOptions): Promise<LoginResult> {
  const origin = normalizeApplicationUrl(options.url);
  const username = normalizeUsername(options.username);
  const access = parseAccess(options.access);
  const connectionName = normalizeConnectionName(options.name);
  if (!options.password) throw new ApplicationError('INVALID_CREDENTIALS', 'Password is required');

  const paramsRes = await serverFetch(origin, `/api/auth/parameters/${encodeURIComponent(username)}`, {
    method: 'GET',
    headers: { 'X-WebMD-Protocol': '3', 'X-WebMD-Browser': '1' }
  }, options.signal);
  if (!paramsRes.ok) {
    throw await parseError(paramsRes, paramsRes.status === 404 ? 'ACCOUNT_NOT_FOUND' : `HTTP_${paramsRes.status}`, 'Failed to fetch account parameters');
  }
  const params = await paramsRes.json() as AuthParametersResponse;

  const root = await deriveRootArgon2id(options.password, fromB64(params.kdfSalt), params.kdfParams);
  let authSecret: string;
  let wrapKey: Uint8Array;
  try {
    authSecret = b64(await deriveSubkey(root, 'webmd-authentication-v1'));
    wrapKey = await deriveSubkey(root, 'webmd-vault-wrapping-v1');
  } finally {
    root.fill(0);
  }

  let cookieHeader = '';
  let sessionId = '';
  let endpointId: string | undefined;

  try {
    const loginRes = await serverFetch(origin, '/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-WebMD-Protocol': '3',
        'X-WebMD-Browser': '1'
      },
      body: JSON.stringify({ username, authSecret, rememberDevice: false })
    }, options.signal);
    if (!loginRes.ok) {
      throw await parseError(loginRes, loginRes.status === 401 ? 'INVALID_CREDENTIALS' : `HTTP_${loginRes.status}`, 'Login failed');
    }
    const setCookies = loginRes.headers.getSetCookie();
    cookieHeader = setCookies.map(item => item.split(';', 1)[0]).filter(Boolean).join('; ');
    const loginData = await loginRes.json() as LoginResponse;
    sessionId = loginData.sessionId;
    endpointId = loginData.endpoint?.id;
    if (!cookieHeader || !sessionId || !loginData.user?.id || !loginData.wrappedVaultKey || !loginData.wrappedVaultNonce) {
      throw new ApplicationError('INVALID_RESPONSE', 'Incomplete login response from server');
    }

    let vaultKey: Uint8Array;
    try {
      vaultKey = await open(
        loginData.wrappedVaultKey,
        loginData.wrappedVaultNonce,
        wrapKey,
        envelopeAad(params.envelopeBinding, username)
      );
    } catch {
      throw new ApplicationError('VAULT_UNLOCK_FAILED', 'Failed to decrypt vault key');
    }

    let credential: Awaited<ReturnType<typeof createApplicationCredential>>;
    try {
      credential = await createApplicationCredential(loginData.user.id, vaultKey);
    } finally {
      vaultKey.fill(0);
    }

    const createRes = await serverFetch(origin, '/api/account/application-connections', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Cookie: cookieHeader,
        'X-WebMD-Protocol': '3',
        'X-WebMD-Browser': '1',
        'X-WebMD-Session': sessionId
      },
      body: JSON.stringify({
        name: connectionName,
        idleTimeoutDays: null,
        expiresAt: null,
        connectionId: credential.connectionId,
        access,
        authSecret: credential.authSecret,
        vaultEnvelope: credential.vaultEnvelope
      })
    }, options.signal);
    if (!createRes.ok) {
      throw await parseError(createRes, `HTTP_${createRes.status}`, 'Failed to create application connection');
    }

    return {
      url: origin,
      access,
      applicationKey: credential.applicationKey,
      connectionId: credential.connectionId,
      connectionName
    };
  } finally {
    wrapKey.fill(0);
    if (cookieHeader && sessionId) {
      await serverFetch(origin, '/api/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          Cookie: cookieHeader,
          'X-WebMD-Protocol': '3',
          'X-WebMD-Browser': '1',
          'X-WebMD-Session': sessionId
        },
        body: JSON.stringify(endpointId ? { endpointId } : {})
      }).catch(() => {});
    }
  }
}

export async function promptLogin(defaults: { url?: string; username?: string; access?: ApplicationAccess; name?: string } = {}): Promise<LoginOptions> {
  const session = createPromptSession();
  try {
    const rawUrl = defaults.url ?? await session.question('Mint Notes server URL: ');
    const url = normalizeApplicationUrl(rawUrl.trim());
    const rawUsername = defaults.username ?? await session.question('Username: ');
    const username = normalizeUsername(rawUsername);
    const password = await session.secret('Password (hidden): ');
    const access = defaults.access ?? parseAccess((await session.question('Access (read/read-write) [read-write]: ')).trim() || 'read-write');
    const name = defaults.name ? normalizeConnectionName(defaults.name) : defaultConnectionName();
    return { url, username, password, access, name };
  } finally {
    session.close();
  }
}
