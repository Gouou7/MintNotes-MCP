import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
const fixtureModules = await build({
  stdin: { contents: [
    "export { createApplicationCredential, VaultCipher, encryptAttachmentBytes } from './vendor/application-client/src/crypto.ts';",
    "export { makeDocument } from './vendor/application-client/src/documentFactory.ts';",
    "export { operationId } from './vendor/application-client/src/lifecycle.ts';"
  ].join('\n'), resolveDir: root, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false
});
const { createApplicationCredential, VaultCipher, encryptAttachmentBytes, makeDocument, operationId } =
  await import('data:text/javascript;base64,' + Buffer.from(fixtureModules.outputFiles[0].contents).toString('base64'));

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

  const control = { offline: false, revoked: false, failWrites: false, writes: 0, requests: 0 };
  const epoch = randomUUID();
  const server = createServer(async (req, res) => {
    const json = (value, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    try {
      control.requests++;
      const bootstrap = grants.get(req.headers.authorization);
      if (!bootstrap) return json({ code: 'APPLICATION_INVALID' }, 401);
      if (control.revoked) return json({ code: 'APPLICATION_REVOKED' }, 401);
      if (control.offline) return json({}, 503);
      assert.equal(req.headers['x-webmd-protocol'], '3');
      const url = new URL(req.url, 'http://127.0.0.1');
      const path = url.pathname.replace(/^\/api\/apps\/v3/, '');
      if (path === '/connection') return json(bootstrap);
      if (path === '/sync/status') return json({ epoch, head: changes.length, floor: 0, lease: 'fixture', reconcile: url.searchParams.get('epoch') !== epoch });
      if (path === '/sync/snapshot') return json({ epoch, objects: [...objects.values()], next: null });
      if (path === '/sync') return json({ epoch, cursor: changes.length, changes: changes.slice(Number(url.searchParams.get('since'))), hasMore: false });
      if (path === '/attachments/' + attachmentId + '/chunks/0') {
        return res.writeHead(200, { 'X-WebMD-Nonce': chunk.nonce, 'X-WebMD-Total-Chunks': '1', 'X-WebMD-Encryption-Version': '1' })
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

test('connects over stdio, applies permissions, reads notes and images, and preserves write receipts', { timeout: 30_000 }, async t => {
  const { url, viewer, editor, note, attachmentId, png, control } = await fixture(t);
  const stateDir = await mkdtemp(join(tmpdir(), 'mint-notes-mcp-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const env = { MINTNOTES_URL: url, MINTNOTES_APPLICATION_KEY: viewer.key, MINTNOTES_STATE_DIR: stateDir };
  const args = { noteId: note.objectId };
  const call = (client, name, arguments_ = {}) => client.callTool({ name: 'mint_notes_' + name, arguments: arguments_ });
  const readTools = ['get', 'list', 'read_attachment', 'search', 'status'].map(name => 'mint_notes_' + name);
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
    const writeTools = ['append', 'create', 'recover', 'trash', 'update'].map(name => 'mint_notes_' + name);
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
  await assert.rejects(run(process.execPath, [cli, 'serve', '--profile', 'absent'], {
    env: { ...process.env, ...env }
  }), error => error.stderr.includes('PROFILE_UNAVAILABLE') && error.stdout === '');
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

test('loads a saved Windows credential with its own server origin', { skip: process.platform !== 'win32', timeout: 15_000 }, async t => {
  const { url, viewer } = await fixture(t);
  const { AsyncEntry } = await import('@napi-rs/keyring');
  const stateDir = await mkdtemp(join(tmpdir(), 'mint-notes-mcp-keyring-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const profile = 'test-' + randomUUID();
  const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  const credentialRef = hash(profile, url, viewer.bootstrap.connection.connectionId);
  const entry = new AsyncEntry('MintNotes-MCP', credentialRef);
  t.after(() => entry.deletePassword());
  await entry.setPassword(viewer.key);
  assert.equal(await entry.getPassword(), viewer.key);
  const profiles = join(stateDir, 'profiles');
  await mkdir(profiles);
  await writeFile(join(profiles, hash(profile) + '.json'), JSON.stringify({ baseUrl: url, credentialRef }));
  await withHost({ MINTNOTES_STATE_DIR: stateDir, MINTNOTES_URL: 'http://127.0.0.1:1', MINTNOTES_APPLICATION_KEY: 'wrong' },
    ['--profile', profile], async client => {
      const { structuredContent } = await client.callTool({ name: 'mint_notes_status' });
      assert.equal(structuredContent.connection.connectionId, viewer.bootstrap.connection.connectionId);
    });
});
