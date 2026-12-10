#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ApplicationError } from '../vendor/application-client/src/protocol.js';
import { configDirectory, loadCredentials, parseAccess, promptConfigure, saveConfig, stateDirectory } from './config.js';
import { loginAndCreateKey, promptLogin } from './login.js';
import { NotesRuntime } from './runtime.js';
import { createServer, errorCode } from './tools.js';

const usage = [
  'mintnotes-mcp login [--url <url>] [--username <name>] [--access read|read-write] [--name <connection-name>]',
  'mintnotes-mcp configure [--url <url>] [--access read|read-write]',
  'mintnotes-mcp serve [--offline-reads]'
].join('\n');

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' },
      username: { type: 'string' },
      access: { type: 'string' },
      name: { type: 'string' },
      'offline-reads': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) { console.log(usage); return; }
  const [command] = positionals;
  if (positionals.length !== 1 || !['login', 'configure', 'serve'].includes(command)) {
    process.stderr.write(usage + '\n');
    process.exitCode = 2;
    return;
  }
  const hasSetupFlag = Boolean(values.url || values.username || values.access || values.name);
  if ((command === 'serve' && hasSetupFlag)
    || (command !== 'serve' && values['offline-reads'])
    || (command === 'configure' && Boolean(values.username || values.name))) {
    process.stderr.write(usage + '\n');
    process.exitCode = 2;
    return;
  }

  const stateRoot = stateDirectory();
  const cfgDir = configDirectory();

  if (command === 'login') {
    const requestedAccess = values.access !== undefined ? parseAccess(values.access) : undefined;
    const input = await promptLogin({
      url: values.url,
      username: values.username,
      access: requestedAccess,
      name: values.name
    });
    const issued = await loginAndCreateKey(input);
    const runtime = new NotesRuntime(stateRoot, {
      baseUrl: issued.url,
      applicationKey: issued.applicationKey,
      access: issued.access
    }, false);
    try {
      const effectiveAccess = await runtime.access();
      await saveConfig(stateRoot, cfgDir, {
        url: issued.url,
        access: effectiveAccess,
        offlineReads: false
      }, issued.applicationKey, new AbortController().signal);
      process.stderr.write(`Logged in and saved config to ${cfgDir} (${effectiveAccess}).\n`);
    } finally {
      await runtime.close();
    }
    return;
  }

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
  const handle = serveStdio(async () => createServer(runtime, await runtime.access()), {
    transport,
    onerror: error => process.stderr.write(errorCode(error) + '\n')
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

main().catch(error => {
  const code = errorCode(error);
  const message = error instanceof ApplicationError ? error.message : 'Check the command, credentials and configuration.';
  process.stderr.write(code + ': ' + message + '\n');
  process.exitCode = 1;
});
