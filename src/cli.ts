#!/usr/bin/env node
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ApplicationError, isVersionMismatchError } from '../vendor/application-client/src/protocol.js';
import { configDirectory, loadCredentials, parseAccess, promptConfigure, saveConfig, stateDirectory, type Credentials } from './config.js';
import { NotesRuntime } from './runtime.js';
import { createServer, errorCode } from './tools.js';
import { APP_VERSION } from './version.js';

const usage = [
  'mintnotes-mcp configure [--url <url>] [--access read|read-write]',
  'mintnotes-mcp serve [--offline-reads]',
  'mintnotes-mcp test (alias: --test)',
  'mintnotes-mcp --version'
].join('\n');

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' },
      access: { type: 'string' },
      'offline-reads': { type: 'boolean' },
      test: { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) { console.log(usage); return; }
  if (values.version) { console.log(APP_VERSION); return; }
  const commands = values.test ? ['test', ...positionals] : positionals;
  const [command] = commands;
  const hasSetupFlag = values.url !== undefined || values.access !== undefined;
  if (commands.length !== 1 || !['configure', 'serve', 'test'].includes(command)
    || (command !== 'configure' && hasSetupFlag)
    || (command !== 'serve' && values['offline-reads'])) {
    process.stderr.write(usage + '\n');
    process.exitCode = 2;
    return;
  }

  const cfgDir = configDirectory();
  if (command === 'test') {
    const access = await checkConnection(await loadCredentials(cfgDir));
    console.log(`Connected to Mint Notes (${access}).`);
    return;
  }

  const stateRoot = stateDirectory();
  if (command === 'configure') {
    const requestedAccess = values.access !== undefined ? parseAccess(values.access) : undefined;
    const input = await promptConfigure({ url: values.url, access: requestedAccess });
    const runtime = new NotesRuntime(stateRoot, {
      baseUrl: input.url,
      applicationKey: input.applicationKey,
      access: input.access
    }, false);
    try {
      const effectiveAccess = await runtime.access();
      await saveConfig(stateRoot, cfgDir, {
        url: input.url,
        access: effectiveAccess,
        offlineReads: false
      }, input.applicationKey, new AbortController().signal);
      process.stderr.write(`Config saved to ${cfgDir} (${effectiveAccess}).\n`);
    } finally {
      await runtime.close();
    }
    return;
  }

  const resolve = () => loadCredentials(cfgDir);
  const credentials = await resolve();
  const offlineReads = Boolean(values['offline-reads'] || credentials.offlineReads);
  const usesEnv = process.env.MINTNOTES_URL !== undefined || process.env.MINTNOTES_APPLICATION_KEY !== undefined;
  const runtime = new NotesRuntime(stateRoot, credentials, offlineReads, usesEnv ? undefined : resolve);
  const transport = new StdioServerTransport();
  const handle = serveStdio(async () => {
    try {
      return createServer(runtime, await runtime.access());
    } catch (error) {
      if (isVersionMismatchError(error)) {
        const code = errorCode(error);
        process.stderr.write(code + ': ' + errorMessage(code, error) + '\n');
        process.exitCode = 1;
        queueMicrotask(() => { void handle.close().catch(() => {}); });
      }
      throw error;
    }
  }, {
    transport,
    onerror: error => { if (!isVersionMismatchError(error)) process.stderr.write(errorCode(error) + '\n'); }
  });
  const sdkClose = transport.onclose;
  transport.onclose = () => {
    sdkClose?.();
    void runtime.close().catch(() => { process.exitCode = 1; });
  };
  const stop = () => { void handle.close().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

async function checkConnection(credentials: Credentials) {
  await using state = await mkdtempDisposable(join(tmpdir(), 'mintnotes-mcp-test-'));
  const runtime = new NotesRuntime(state.path, credentials, false);
  try {
    return await runtime.access();
  } catch (error) {
    if (error instanceof ApplicationError && error.code === 'OFFLINE_WRITE_DISABLED') {
      throw new ApplicationError('NETWORK_UNAVAILABLE', 'The notes server is unavailable');
    }
    throw error;
  } finally {
    await runtime.close();
  }
}

function errorMessage(code: string, error: unknown): string {
  if (code === 'CLIENT_UPGRADE_REQUIRED' || code === 'PROTOCOL_UPGRADE_REQUIRED') {
    return 'Upgrade mintnotes-mcp to connect to this Mint Notes server.';
  }
  if (code === 'SERVER_UPGRADE_REQUIRED') {
    return 'Upgrade the Mint Notes server to connect with this mintnotes-mcp version.';
  }
  return error instanceof ApplicationError ? error.message : 'Check the command, credentials and configuration.';
}

main().catch(error => {
  const code = errorCode(error);
  process.stderr.write(code + ': ' + errorMessage(code, error) + '\n');
  process.exitCode = 1;
});
