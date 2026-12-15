/**
 * Starts a throwaway Postgres 17 for the test run, applies every migration,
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
    persistent: false,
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
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  };
}
