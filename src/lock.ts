import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

export function digest(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

// A separate, empty SQLite file provides an OS-backed lock. Process exit releases it,
// and a slow network call never holds a transaction on the actual notes database.
export async function withLock<T>(root: string, name: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const directory = join(root, 'locks');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(directory, name + '.sqlite'));
  try {
    for (;;) {
      signal.throwIfAborted();
      try {
        lock.exec('BEGIN IMMEDIATE');
        break;
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5) throw error;
        await delay(80, undefined, { signal });
      }
    }
    return await work();
  } finally {
    lock.close();
  }
}
