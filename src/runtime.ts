import { ApplicationClient } from '../vendor/application-client/src/node/client.js';
import { parseApplicationKey } from '../vendor/application-client/src/crypto.js';
import { ApplicationError, type ApplicationAccess } from '../vendor/application-client/src/protocol.js';
import type { Credentials } from './config.js';
import { digest, withLock } from './lock.js';

const writeToolNames = new Set([
  'mint_notes_create',
  'mint_notes_update',
  'mint_notes_append',
  'mint_notes_trash',
  'mint_notes_recover',
  'mint_notes_create_folder',
  'mint_notes_update_folder',
  'mint_notes_trash_folder',
  'mint_notes_restore_folder'
]);

export class NotesRuntime {
  private client?: ApplicationClient;
  private lifetime = new AbortController();
  private lock: string;
  private inFlight = new Set<Promise<unknown>>();

  constructor(private root: string, private credentials: Credentials, private offlineReads: boolean,
    private reload?: () => Promise<Credentials>) {
    const { connectionId, seed } = parseApplicationKey(credentials.applicationKey);
    seed.fill(0);
    this.lock = digest('connection', credentials.baseUrl, connectionId);
  }

  execute(tool: string, args: Record<string, unknown>, requestSignal?: AbortSignal) {
    if (this.credentials.access === 'read' && writeToolNames.has(tool)) {
      return Promise.reject(new ApplicationError('LOCAL_READ_ONLY', 'Local configuration restricts this connection to read-only'));
    }
    const signal = requestSignal ? AbortSignal.any([this.lifetime.signal, requestSignal]) : this.lifetime.signal;
    const task = withLock(this.root, this.lock, signal, async () => {
      if (this.reload) {
        const current = await this.reload();
        if (current.baseUrl !== this.credentials.baseUrl
          || current.applicationKey !== this.credentials.applicationKey
          || current.access !== this.credentials.access
          || Boolean(current.offlineReads) !== Boolean(this.credentials.offlineReads)) {
          throw new ApplicationError('CONFIG_CHANGED', 'Restart with the current configuration');
        }
      }
      this.client ??= await ApplicationClient.open({
        baseUrl: this.credentials.baseUrl,
        applicationKey: this.credentials.applicationKey,
        stateDir: this.root,
        offlineReads: this.offlineReads
      });
      return this.client.execute(tool, args, signal);
    });
    this.inFlight.add(task);
    return task.finally(() => this.inFlight.delete(task));
  }

  async access(): Promise<ApplicationAccess> {
    const result = await this.execute('mint_notes_status', {}) as { connection: { access: ApplicationAccess } };
    if (this.credentials.access === 'read' || result.connection.access === 'read') return 'read';
    return 'read-write';
  }

  async close() {
    this.lifetime.abort();
    await Promise.allSettled(this.inFlight);
    await this.client?.close();
    this.credentials = { baseUrl: '', applicationKey: '' };
  }
}
