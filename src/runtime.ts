import { ApplicationClient } from '../vendor/application-client/src/node/client.js';
import { parseApplicationKey } from '../vendor/application-client/src/crypto.js';
import { ApplicationError, type ApplicationAccess } from '../vendor/application-client/src/protocol.js';
import type { Credentials } from './config.js';
import { digest, withLock } from './lock.js';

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
    const signal = requestSignal ? AbortSignal.any([this.lifetime.signal, requestSignal]) : this.lifetime.signal;
    const task = withLock(this.root, this.lock, signal, async () => {
      if (this.reload) {
        const current = await this.reload();
        if (current.baseUrl !== this.credentials.baseUrl || current.applicationKey !== this.credentials.applicationKey)
          throw new ApplicationError('PROFILE_CHANGED', 'Restart with the current credentials');
      }
      this.client ??= await ApplicationClient.open({ ...this.credentials, stateDir: this.root, offlineReads: this.offlineReads });
      return this.client.execute(tool, args, signal);
    });
    this.inFlight.add(task);
    return task.finally(() => this.inFlight.delete(task));
  }

  async access(): Promise<ApplicationAccess> {
    const result = await this.execute('mint_notes_status', {}) as { connection: { access: ApplicationAccess } };
    return result.connection.access;
  }

  async close() {
    this.lifetime.abort();
    await Promise.allSettled(this.inFlight);
    await this.client?.close();
    this.credentials = { baseUrl: '', applicationKey: '' };
  }
}
