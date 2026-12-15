import { randomUUID } from 'node:crypto';
import { afterAll, inject } from 'vitest';
import { createDb, type Db } from '../src/client';
import { brand, user } from '../src/schema';

/** One connection pool per test file, big enough for the concurrency tests. */
export function useDb(): Db {
  const handle = createDb(inject('databaseUrl'), { maxConnections: 25 });
  afterAll(() => handle.close());
  return handle.db;
}

export async function makeBrand(db: Db, fields: Partial<typeof brand.$inferInsert> = {}) {
  const [row] = await db
    .insert(brand)
    .values({ name: `Brand ${randomUUID().slice(0, 8)}`, ...fields })
    .returning();
  return row!;
}

export async function makeAdmin(db: Db) {
  const id = randomUUID();
  await db.insert(user).values({ id, name: 'Admin', email: `${id}@admin.test`, role: 'admin' });
  return id;
}

export async function makeOwner(db: Db, brandId: string) {
  const id = randomUUID();
  await db.insert(user).values({ id, name: 'Owner', email: `${id}@owner.test`, role: 'owner', brandId });
  return id;
}

export const videoJob = { type: 'video', audience: 'men', suitType: 'corporate' } as const;
export const photoJob = { type: 'photo', audience: 'women', suitType: 'wedding' } as const;
