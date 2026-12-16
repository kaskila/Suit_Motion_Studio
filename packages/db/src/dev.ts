/**
 * Helpers for the developer CLI (`pnpm job ...`). They refuse to run in
 * production, where brands are created by an admin and credits are bought.
 */
import { eq } from 'drizzle-orm';
import type { Db } from './client';
import { changeCredits } from './ledger';
import { brand, user } from './schema';
import type { Brand } from './scoped';

/**
 * Find the brand with this name, or create it with a placeholder owner, and
 * top its credits up to `minCredits` with a pilot grant.
 */
export async function ensureDevBrand(
  db: Db,
  name: string,
  opts: { minCredits: number; nodeEnv: string },
): Promise<Brand> {
  if (opts.nodeEnv === 'production') throw new Error('ensureDevBrand is for development only');
  let [b] = await db.select().from(brand).where(eq(brand.name, name)).limit(1);
  if (!b) {
    [b] = await db
      .insert(brand)
      .values({ name, locations: [{ label: 'Main store', city: 'Lusaka' }] })
      .returning();
    // `.invalid` can never receive mail; the log mailer shows what would be sent.
    await db.insert(user).values({
      id: `dev-owner-${b!.id}`,
      name: `${name} owner`,
      email: `owner-${b!.id.slice(0, 8)}@dev.invalid`,
      role: 'owner',
      brandId: b!.id,
    });
  }
  if (b!.creditBalance < opts.minCredits) {
    await changeCredits(db, {
      brandId: b!.id,
      delta: opts.minCredits - b!.creditBalance,
      reason: 'pilot_grant',
      note: 'dev CLI top-up',
    });
    [b] = await db.select().from(brand).where(eq(brand.id, b!.id));
  }
  return b!;
}
