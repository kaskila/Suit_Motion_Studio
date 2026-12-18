import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { requireOwner } from '@/server/session';

export default async function StoreLayout({ children }: { children: ReactNode }) {
  const { user, brand } = await requireOwner();
  const [b, balance] = await Promise.all([brand.brand.get(), brand.credits.balance()]);
  return (
    <Shell
      area={b?.name ?? 'Store'}
      who={user.email}
      home="/app"
      account="/app/password"
      links={[
        { href: '/app', label: 'Jobs' },
        { href: '/app/new', label: 'New job' },
        { href: '/app/store', label: 'Store details' },
        { href: '/app/credits', label: 'Credits' },
      ]}
      aside={
        <span className="whitespace-nowrap rounded-full bg-stone-100 px-3 py-1 font-medium text-stone-800">
          {balance} credit{balance === 1 ? '' : 's'}
        </span>
      }
    >
      {b?.status === 'suspended' && (
        <p className="mb-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">
          This store is suspended, so new jobs cannot start. Contact Suit Motion Studio.
        </p>
      )}
      {children}
    </Shell>
  );
}
