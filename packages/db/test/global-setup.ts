/**
 * Starts a throwaway Postgres (18.7) for the test run, applies every migration,
 * and hands the URL to the tests. Nothing to install and no account needed.
 * See docs/decisions/0019-embedded-postgres-for-tests.md.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import type { TestProject } from 'vitest/node';
import { createDb } from '../src/client';
import { runMigrations } from '../src/migrate';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export default async function setup(project: TestProject) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sms-pg-'));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port,
    // We delete the folder ourselves below: the library's own cleanup runs
    // inside stop() and fails with EBUSY on Windows while files are still closing.
    persistent: true,
    // Neon is UTF-8. Without this, Windows creates the cluster in WIN1252 and
    // text such as the emoji in the caption prompt cannot be stored.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase('sms_test');

  const databaseUrl = `postgres://postgres:postgres@127.0.0.1:${port}/sms_test`;
  const handle = createDb(databaseUrl, { maxConnections: 1 });
  try {
    await runMigrations(handle.db);
  } finally {
    await handle.close();
  }

  project.provide('databaseUrl', databaseUrl);

  return async () => {
    await pg.stop();
    // A leftover temp folder is harmless; a failed test run because of one is not.
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
  };
}
