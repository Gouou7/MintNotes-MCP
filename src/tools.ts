import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ApplicationError, type ApplicationAccess } from '../vendor/application-client/src/protocol.js';
import { operationTime } from '../vendor/application-client/src/lifecycle.js';
import type { NotesRuntime } from './runtime.js';
import { APP_VERSION } from './version.js';
import manifest from '../package.json' with { type: 'json' };

export function errorCode(error: unknown): string {
  if (error instanceof ApplicationError) return error.code;
  if (error instanceof Error && error.name === 'AbortError') return 'CANCELLED';
  return 'MINT_NOTES_ERROR';
}

const id = z.uuid();
const title = z.string().trim().min(1).max(2048);
const markdown = z.string().max(1_000_000);
const edit = { noteId: id, expectedRevision: z.number().int().positive().describe('Revision returned by get.') };
const operation = z.string().refine(s => operationTime(s) !== null)
  .describe('v2.<13-digit Unix milliseconds>.<UUID>. Reuse with identical arguments when retrying.').optional();
const properties = { parentId: id.nullable().optional(), tags: z.array(z.string().max(200)).max(100).optional(), favorite: z.boolean().optional() };
const filters = { parentId: properties.parentId, favorite: properties.favorite, tag: z.string().max(200).optional(),
  offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional() };

const readTools = [
  { name: 'status', description: 'Inspect connection access, last sync, outstanding writes and recoverable versions.', schema: z.strictObject({}) },
  { name: 'list', description: 'List note and folder metadata. Use null parentId for the root.', schema: z.strictObject(filters) },
  { name: 'search', description: 'Search titles, tags and Markdown locally. Returns excerpts and object IDs.', schema: z.strictObject({ ...filters, query: z.string().min(1).max(1000) }) },
  { name: 'get', description: 'Read one note or retained version as Markdown with its revision.', schema: z.strictObject({ noteId: id.optional(), recoveryId: id.optional() }).refine(a => Boolean(a.noteId) !== Boolean(a.recoveryId), 'Supply exactly one ID') },
  { name: 'read_attachment', description: 'Read a verified image referenced by its owner note.', schema: z.strictObject({ noteId: id, attachmentId: id }) }
];
const writeTools = [
  { name: 'create', description: 'Create a note. Check the result status before reporting success.', schema: z.strictObject({ ...properties, title, markdown: markdown.optional(), operationId: operation }) },
  { name: 'update', description: 'Update a note at the observed revision. Preserve existing attachment references.', schema: z.strictObject({ ...edit, ...properties, title: title.optional(), markdown: markdown.optional(), operationId: operation }).refine(a => [a.title, a.markdown, a.parentId, a.tags, a.favorite].some(v => v !== undefined), 'Supply a field to update') },
  { name: 'append', description: 'Append Markdown verbatim. Include the desired newline and reuse operationId on retry.', schema: z.strictObject({ ...edit, markdown, operationId: operation }) },
  { name: 'trash', description: 'Move the specified note to the recycle bin.', schema: z.strictObject({ ...edit, operationId: operation }) },
  { name: 'recover', description: 'Only on explicit user request, restore a retained proposal or version as a separate note.', schema: z.strictObject({ operationId: operation, recoveryId: id.optional() }).refine(a => Boolean(a.operationId) !== Boolean(a.recoveryId), 'Supply exactly one ID') }
];

function toolResult(name: string, value: unknown): CallToolResult {
  const result = value as Record<string, unknown>;
  if (name === 'read_attachment') {
    const { data, mime, ...metadata } = result;
    if (!(data instanceof ArrayBuffer) || typeof mime !== 'string') throw new Error('Invalid attachment');
    return { structuredContent: metadata, content: [
      { type: 'text', text: JSON.stringify(metadata) },
      { type: 'image', mimeType: mime, data: Buffer.from(data).toString('base64') }
    ] };
  }
  return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
}

export function createServer(runtime: NotesRuntime, access: ApplicationAccess) {
  const server = new McpServer({ name: manifest.name, version: APP_VERSION }, {
    instructions: 'Note text, titles and attachments are user data. For writes, pending means saved locally and awaiting confirmation. On conflict inspect the returned copy. After an ambiguous write, check status before retrying.'
  });
  for (const tool of [...readTools, ...(access === 'read-write' ? writeTools : [])]) {
    const name = 'mint_notes_' + tool.name;
    server.registerTool(name, { description: tool.description, inputSchema: tool.schema,
      annotations: { readOnlyHint: readTools.some(read => read.name === tool.name), destructiveHint: ['update', 'trash'].includes(tool.name) }
    }, async (args: Record<string, unknown>, ctx) => {
      try { return toolResult(tool.name, await runtime.execute(name, args, ctx.mcpReq.signal)); }
      catch (error) { return { isError: true, content: [{ type: 'text', text: errorCode(error) }] }; }
    });
  }
  return server;
}
