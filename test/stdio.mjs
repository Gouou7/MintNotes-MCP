import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = process.env.MINTNOTES_TEST_CLI || join(root, 'dist', 'cli.js');
const run = promisify(execFile);
const readTools = ['get', 'list', 'list_folders', 'preview_folder_trash', 'read_attachment', 'search', 'status'].map(name => 'mint_notes_' + name);
const writeTools = ['append', 'create', 'create_folder', 'recover', 'restore_folder', 'trash', 'trash_folder', 'update', 'update_folder'].map(name => 'mint_notes_' + name);
const fixtureModules = await build({
  stdin: { contents: [
    "export { createApplicationCredential, encryptAttachmentBytes, VaultCipher } from './vendor/application-client/src/crypto.ts';",
    "export { makeDocument } from './vendor/application-client/src/documentFactory.ts';",
    "export { operationId } from './vendor/application-client/src/lifecycle.ts';",
    "export { saveConfig } from './src/config.ts';"
  ].join('\n'), resolveDir: root, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false
});
const {
  createApplicationCredential, encryptAttachmentBytes, VaultCipher,
  makeDocument, operationId, saveConfig
} = await import('data:text/javascript;base64,' + Buffer.from(fixtureModules.outputFiles[0].contents).toString('base64'));

async function fixture(t) {
  const userId = randomUUID();
  const vaultKey = crypto.getRandomValues(new Uint8Array(32));
  const grants = new Map();
  const serverTime = new Date().toISOString();
  async function grant(access) {
    const value = await createApplicationCredential(userId, vaultKey);
    const connection = { connectionId: value.connectionId, name: 'Test', access, createdAt: serverTime,
      lastUsedAt: null, revokedAt: null, validUntil: null, expiresAt: null, idleTimeoutDays: null, status: 'active' };
    const bootstrap = { userId, serverTime, connection, vaultEnvelope: value.vaultEnvelope, protocolVersion: 3,
      applicationVersion: '3.1', minClientApplicationVersion: '3.1',
      objectSchemaVersion: 2, encryptionVersion: 1, historyEnabled: false, bodyChunkingEnabled: false };
    grants.set('Bearer ' + value.connectionId + '.' + value.authSecret, bootstrap);
    return { key: value.applicationKey, bootstrap };
  }
  const viewer = await grant('read');
  const editor = await grant('read-write');
  vaultKey.fill(0);

  const cipher = await VaultCipher.unlock(editor.key, editor.bootstrap);
  const note = makeDocument([], 'note', 'Mint fixture', null, 'Searchable fixture body');
  const attachmentId = randomUUID();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yX1sAAAAASUVORK5CYII=', 'base64');
  const { metadata, chunks: [chunk] } = await encryptAttachmentBytes({ userId, attachmentId, ownerNoteId: note.objectId,
    originalName: 'sample.png', mime: 'image/png', data: Uint8Array.from(png).buffer, chunkSize: 1024 * 1024 });
  note.attachmentIds = [attachmentId];
  note.markdown += '\n![sample](webmd-attachment:' + attachmentId + ')';
  const objects = new Map();
  const changes = [];
  function put(object) {
    objects.set(object.objectId, object);
    changes.push({ ...object, sequence: changes.length + 1 });
  }
  async function seal(objectId, value) {
    put({ ...(await cipher.encryptObject(objectId, value.kind, 1, value)), objectId,
      objectType: value.kind, revision: 1, deleted: false });
  }
  await seal(note.objectId, note);
  await seal(attachmentId, metadata);
  cipher.dispose();

  const control = { offline: false, revoked: false, failWrites: false, serverVersion: '3.1', writes: 0, requests: 0 };
  const epoch = randomUUID();

  const server = createServer(async (req, res) => {
    const versionHeaders = control.serverVersion ? { 'X-WebMD-App-Server-Version': control.serverVersion } : {};
    const json = (value, status = 200, headers = {}) => res.writeHead(status, { 'Content-Type': 'application/json', ...versionHeaders, ...headers }).end(JSON.stringify(value));
    try {
      control.requests++;
      const url = new URL(req.url, 'http://127.0.0.1');

      const bootstrap = grants.get(req.headers.authorization);
      if (!bootstrap) return json({ code: 'APPLICATION_INVALID' }, 401);
      if (control.revoked) return json({ code: 'APPLICATION_REVOKED' }, 401);
      if (control.offline) return json({}, 503);
      assert.equal(req.headers['x-webmd-protocol'], '3');
      assert.equal(req.headers['x-webmd-app-client-version'], '3.1');
      assert.equal(req.headers['x-webmd-app-supported-server'], '3.1-3.*');
      const path = url.pathname.replace(/^\/api\/apps\/v3/, '');
      if (path === '/connection') return json({ ...bootstrap, applicationVersion: control.serverVersion || undefined });
      if (path === '/sync/status') return json({ epoch, head: changes.length, floor: 0, lease: 'fixture', reconcile: url.searchParams.get('epoch') !== epoch });
      if (path === '/sync/snapshot') return json({ epoch, objects: [...objects.values()], next: null });
      if (path === '/sync') return json({ epoch, cursor: changes.length, changes: changes.slice(Number(url.searchParams.get('since'))), hasMore: false });
      if (path === '/attachments/' + attachmentId + '/chunks/0') {
        return res.writeHead(200, { ...versionHeaders, 'X-WebMD-Nonce': chunk.nonce, 'X-WebMD-Total-Chunks': '1', 'X-WebMD-Encryption-Version': '1' })
          .end(Buffer.from(chunk.ciphertext));
      }
      if (req.method === 'PUT' && path.startsWith('/objects/')) {
        assert.equal(bootstrap.connection.access, 'read-write');
        const body = JSON.parse(await new Response(req).text());
        assert.equal('markdown' in body, false);
        if (control.failWrites) return json({}, 503);
        if (control.pauseWrites) await delay(180);
        const objectId = path.split('/').at(-1);
        if (body.baseRevision !== (objects.get(objectId)?.revision ?? 0)) return json({}, 409);
        const revision = body.baseRevision + 1;
        put({ ...body, objectId, revision });
        control.writes++;
        return json({ revision });
      }
      json({}, 404);
    } catch (error) { json({}, 500); t.diagnostic(String(error)); }
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  return { url: 'http://127.0.0.1:' + server.address().port, viewer, editor, note, attachmentId, png, control };
}

async function withHost(env, args, work) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'serve', ...args], env, stderr: 'pipe' });
  const client = new Client({ name: 'stdio-test', version: '1.0.0' });
  let diagnostics = '';
  transport.stderr.on('data', data => { diagnostics += data; });
  try {
    await client.connect(transport);
    return await work(client);
  } catch (error) { throw new Error(error.message + '\n' + diagnostics, { cause: error }); }
  finally { await client.close(); }
}

test('exposes folder tools by permission and resumes previewed trash operations after a host restart', { timeout: 30_000 }, async t => {
  const { url, viewer, editor, control } = await fixture(t);
  const stateDir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-folders-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const env = { MINTNOTES_URL: url, MINTNOTES_APPLICATION_KEY: editor.key, MINTNOTES_STATE_DIR: stateDir };
  async function call(client, name, args) {
    const result = await client.callTool({ name: 'mint_notes_' + name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return result.structuredContent;
  }

  const request = await withHost(env, [], async client => {
    const root = await call(client, 'create_folder', { title: 'Project' });
    const child = await call(client, 'create_folder', { title: 'Reports', parentId: root.folderId });
    const edited = await call(client, 'update_folder', { folderId: child.folderId, expectedRevision: child.revision, title: 'Archive' });
    assert.equal(edited.status, 'committed');
    await call(client, 'create', { title: 'Meeting', parentId: child.folderId });
    const preview = await call(client, 'preview_folder_trash', { folderId: root.folderId, action: 'trash' });
    assert.deepEqual(preview.items.map(item => item.title), ['Meeting', 'Archive', 'Project']);
    const args = { folderId: root.folderId, previewToken: preview.previewToken, operationId: operationId() };
    control.failWrites = true;
    const pending = await call(client, 'trash_folder', args);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.completed, 0);
    return args;
  });

  control.failWrites = false;
  await withHost(env, [], async client => {
    const status = await call(client, 'status', {});
    assert.equal(status.folderOperations[0].operationId, request.operationId);
    const trashed = await call(client, 'trash_folder', request);
    assert.equal(trashed.status, 'committed');
    assert.equal(trashed.completed, 3);
    assert.equal((await call(client, 'trash_folder', request)).completed, 3);
    assert.deepEqual((await call(client, 'list_folders', { state: 'trashed', parentId: null })).items.map(item => item.folderId), [request.folderId]);
    const preview = await call(client, 'preview_folder_trash', { folderId: request.folderId, action: 'restore' });
    assert.deepEqual(preview.items.map(item => item.title), ['Project', 'Archive', 'Meeting']);
    const restored = await call(client, 'restore_folder', { folderId: request.folderId, previewToken: preview.previewToken, operationId: operationId() });
    assert.equal(restored.status, 'committed');
    assert.equal(restored.completed, 3);
  });

  await withHost({ ...env, MINTNOTES_APPLICATION_KEY: viewer.key }, [], async client => {
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), readTools);
    const result = await call(client, 'list_folders', { parentId: null });
    assert.deepEqual(result.items.map(item => item.folderId), [request.folderId]);
  });
});

test('checks live connectivity with stored and environment credentials', { timeout: 30_000 }, async t => {
  const { url, editor, control } = await fixture(t);
  const directory = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const configDir = join(directory, 'config');
  const stateDir = join(directory, 'state');
  await saveConfig(directory, configDir, { url, access: 'read', offlineReads: true }, editor.key, new AbortController().signal);

  const env = {
    ...process.env,
    MINTNOTES_CONFIG_DIR: configDir,
    MINTNOTES_STATE_DIR: stateDir,
    MINTNOTES_URL: undefined,
    MINTNOTES_APPLICATION_KEY: undefined,
    MINTNOTES_ACCESS: undefined
  };
  const check = (arg = 'test', overrides = {}) => run(process.execPath, [cli, arg], { env: { ...env, ...overrides }, timeout: 5000 });
  const failsWith = code => error => error.code === 1 && error.stdout === '' && error.stderr.startsWith(code + ':');

  assert.equal((await check()).stdout, 'Connected to Mint Notes (read).\n');
  const fromEnv = await check('--test', { MINTNOTES_URL: url, MINTNOTES_APPLICATION_KEY: editor.key });
  assert.equal(fromEnv.stdout, 'Connected to Mint Notes (read-write).\n');

  control.offline = true;
  await assert.rejects(check(), failsWith('NETWORK_UNAVAILABLE'));
  control.offline = false;
  control.revoked = true;
  await assert.rejects(check(), failsWith('APPLICATION_REVOKED'));
  control.revoked = false;
  control.serverVersion = '4.0';
  await assert.rejects(check(), failsWith('CLIENT_UPGRADE_REQUIRED'));

  assert.equal(control.requests, 5);
  assert.equal(control.writes, 0);
  await assert.rejects(stat(stateDir), { code: 'ENOENT' });
});

test('connects over stdio, applies permissions, reads notes and images, and preserves write receipts', { timeout: 30_000 }, async t => {
  const { url, viewer, editor, note, attachmentId, png, control } = await fixture(t);
  const stateDir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-'));
  const emptyConfigDir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-empty-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  t.after(() => rm(emptyConfigDir, { recursive: true, force: true }));
  const env = { MINTNOTES_URL: url, MINTNOTES_APPLICATION_KEY: viewer.key, MINTNOTES_STATE_DIR: stateDir };
  const args = { noteId: note.objectId };
  const call = (client, name, arguments_ = {}) => client.callTool({ name: 'mint_notes_' + name, arguments: arguments_ });
  const tools = async client => (await client.listTools()).tools.map(item => item.name).sort();

  await withHost(env, [], async client => {
    assert.deepEqual(await tools(client), readTools);
    const result = await call(client, 'search', { query: 'fixture' });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    assert.equal(result.structuredContent.items[0].objectId, note.objectId);
    assert.equal((await call(client, 'get', args)).structuredContent.markdown, note.markdown);
    const image = await call(client, 'read_attachment', { ...args, attachmentId });
    assert.equal(image.structuredContent.offline, false);
    assert.deepEqual(image.content[1], { type: 'image', mimeType: 'image/png', data: png.toString('base64') });
    control.offline = true;
    assert.equal((await call(client, 'get', args)).content[0].text, 'OFFLINE_WRITE_DISABLED');
  });
  await withHost(env, ['--offline-reads'], async client => {
    const offline = (await call(client, 'get', args)).structuredContent;
    assert.equal(offline.offline, true);
    assert.ok(offline.lastSyncedAt);
    control.offline = false;
    control.revoked = true;
    assert.equal((await call(client, 'get', args)).content[0].text, 'APPLICATION_REVOKED');
    control.revoked = false;
    control.offline = true;
    assert.equal((await call(client, 'get', args)).content[0].text, 'APPLICATION_REVOKED');
  });
  control.offline = false;
  await withHost({ ...env, MINTNOTES_APPLICATION_KEY: editor.key }, [], async client => {
    assert.deepEqual(await tools(client), [...readTools, ...writeTools].sort());
    const append = { ...args, operationId: operationId(), expectedRevision: 1, markdown: '\nAppended once' };
    control.failWrites = true;
    assert.equal((await call(client, 'append', append)).structuredContent.status, 'pending');
    const status = await call(client, 'status');
    assert.equal(status.structuredContent.pendingOperations[0].operationId, append.operationId);
    control.failWrites = false;
    assert.equal((await call(client, 'append', append)).structuredContent.status, 'committed');
    assert.equal((await call(client, 'append', append)).structuredContent.revision, 2);
    assert.equal((await call(client, 'append', { ...append, operationId: operationId() })).content[0].text, 'REVISION_CONFLICT');
    assert.equal((await call(client, 'get', args)).structuredContent.markdown, note.markdown + append.markdown);
    assert.equal(control.writes, 1);

    await withHost({ ...env, MINTNOTES_APPLICATION_KEY: editor.key }, [], async other => {
      control.pauseWrites = true;
      const next = { ...args, expectedRevision: 2, markdown: '\nConcurrent append' };
      const results = await Promise.all([call(client, 'append', next), call(other, 'append', next)]);
      assert.equal(results.filter(result => result.structuredContent?.status === 'committed').length, 1);
      assert.equal(results.filter(result => result.content[0]?.text === 'REVISION_CONFLICT').length, 1);
      assert.equal(control.writes, 2);
    });
  });

  const count = control.requests;
  await assert.rejects(run(process.execPath, [cli, 'serve'], {
    env: { ...process.env, ...env, MINTNOTES_APPLICATION_KEY: '' }
  }), error => error.stderr.includes('ENV_PAIR_REQUIRED') && error.stdout === '');
  await assert.rejects(run(process.execPath, [cli, 'serve'], {
    env: { ...process.env, MINTNOTES_STATE_DIR: stateDir, MINTNOTES_CONFIG_DIR: emptyConfigDir }
  }), error => error.stderr.includes('CONFIG_UNAVAILABLE') && error.stdout === '');
  assert.equal(control.requests, count);

  const child = spawn(process.execPath, [cli, 'serve'], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    const exited = once(child, 'exit');
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.end();
    assert.deepEqual(await Promise.race([exited, delay(5000, null, { ref: false })]), [0, null]);
  } finally { if (child.exitCode === null) child.kill(); }
});

test('stores application-connection credentials safely, enforces local read-only cap, and rejects password login', { timeout: 30_000 }, async t => {
  const { url, editor, note, control } = await fixture(t);
  const stateDir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-config-state-'));
  const configDir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-config-dir-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  t.after(() => rm(configDir, { recursive: true, force: true }));

  const beforeRequests = control.requests;
  await assert.rejects(run(process.execPath, [cli, 'login', '--url', url]), error => error.code === 2 && error.stderr.includes('mintnotes-mcp configure'));
  assert.equal(control.requests, beforeRequests);

  await saveConfig(stateDir, configDir, { url, access: 'read', offlineReads: false }, editor.key, new AbortController().signal);
  const storedConfig = JSON.parse(await readFile(join(configDir, 'config.json'), 'utf8'));
  assert.deepEqual(storedConfig, { url, access: 'read', offlineReads: false });
  if (process.platform !== 'win32') {
    assert.equal((await stat(join(configDir, 'config.json'))).mode & 0o777, 0o600);
    assert.equal((await stat(join(configDir, 'application.key'))).mode & 0o777, 0o600);
  }

  const tools = async client => (await client.listTools()).tools.map(item => item.name).sort();

  // Local access=read caps a server-side read-write application key to read-only
  await withHost({ MINTNOTES_STATE_DIR: stateDir, MINTNOTES_CONFIG_DIR: configDir }, [], async client => {
    assert.deepEqual(await tools(client), readTools);
    const got = await client.callTool({ name: 'mint_notes_get', arguments: { noteId: note.objectId } });
    assert.equal(got.structuredContent.markdown, note.markdown);
  });

  // Switching config.json access to read-write enables all tools without re-issuing the key
  await writeFile(join(configDir, 'config.json'), JSON.stringify({ url, access: 'read-write', offlineReads: false }, null, 2) + '\n');
  await withHost({ MINTNOTES_STATE_DIR: stateDir, MINTNOTES_CONFIG_DIR: configDir }, [], async client => {
    assert.deepEqual(await tools(client), [...readTools, ...writeTools].sort());
    control.serverVersion = '';
    assert.equal((await client.callTool({ name: 'mint_notes_get', arguments: { noteId: note.objectId } })).content[0].text, 'SERVER_UPGRADE_REQUIRED');
    control.serverVersion = '4.0';
    assert.equal((await client.callTool({ name: 'mint_notes_get', arguments: { noteId: note.objectId } })).content[0].text, 'CLIENT_UPGRADE_REQUIRED');
    control.serverVersion = '3.1';
    assert.equal((await client.callTool({ name: 'mint_notes_get', arguments: { noteId: note.objectId } })).structuredContent.markdown, note.markdown);
  });

  control.serverVersion = '4.0';
  await assert.rejects(
    withHost({ MINTNOTES_STATE_DIR: stateDir, MINTNOTES_CONFIG_DIR: configDir }, [], async () => {}),
    error => error.message.includes('CLIENT_UPGRADE_REQUIRED')
  );
  control.serverVersion = '3.1';

  if (process.platform !== 'win32') {
    await chmod(join(configDir, 'application.key'), 0o644);
    await assert.rejects(run(process.execPath, [cli, 'serve'], {
      env: { ...process.env, MINTNOTES_STATE_DIR: stateDir, MINTNOTES_CONFIG_DIR: configDir }
    }), error => error.stderr.includes('INSECURE_KEY_PERMISSIONS'));

    const externalKey = join(stateDir, 'external.key');
    await writeFile(externalKey, editor.key + '\n', { mode: 0o600 });
    await rm(join(configDir, 'application.key'));
    await symlink(externalKey, join(configDir, 'application.key'));
    await assert.rejects(run(process.execPath, [cli, 'serve'], {
      env: { ...process.env, MINTNOTES_STATE_DIR: stateDir, MINTNOTES_CONFIG_DIR: configDir }
    }), error => error.stderr.includes('INSECURE_KEY_PERMISSIONS'));
  }
});
