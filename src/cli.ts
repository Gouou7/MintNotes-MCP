#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ApplicationError } from '../vendor/application-client/src/protocol.js';
import { loadCredentials, promptCredentials, saveProfile, stateDirectory } from './config.js';
import { NotesRuntime } from './runtime.js';
import { createServer, errorCode } from './tools.js';

const usage = 'mint-notes-mcp configure --profile <name>\nmint-notes-mcp serve [--profile <name>] [--offline-reads]';
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    profile: { type: 'string' }, 'offline-reads': { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
  } });
  if (values.help) { console.log(usage); return; }
  const [command] = positionals;
  const profile = values.profile;
  if (positionals.length !== 1 || !['configure', 'serve'].includes(command)
    || (profile !== undefined && (!profile.trim() || profile.length > 80))
    || (command === 'configure' && (!profile || values['offline-reads']))) {
    process.stderr.write(usage + '\n');
    process.exitCode = 2;
    return;
  }
  const root = stateDirectory();
  if (command === 'configure') {
    const credentials = await promptCredentials();
    const runtime = new NotesRuntime(root, credentials, false);
    try {
      const access = await runtime.access();
      await saveProfile(root, profile!, credentials, new AbortController().signal);
      process.stderr.write('Profile saved (' + access + ').\n');
    } finally { await runtime.close(); }
    return;
  }
  const resolve = () => loadCredentials(root, profile);
  const runtime = new NotesRuntime(root, await resolve(), Boolean(values['offline-reads']), profile ? resolve : undefined);
  const transport = new StdioServerTransport();
  const handle = serveStdio(async () => createServer(runtime, await runtime.access()), {
    transport, onerror: error => process.stderr.write(errorCode(error) + '\n')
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
  const message = error instanceof ApplicationError ? error.message : 'Check the command, credentials and platform configuration.';
  process.stderr.write(code + ': ' + message + '\n');
  process.exitCode = 1;
});
