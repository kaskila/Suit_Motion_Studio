import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { requireAdmin } from '@/server/session';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { user, admin } = await requireAdmin();
  const review = await admin.jobs.list({ needsReview: true, limit: 100 });
  return (
    <Shell
      area="Admin"
      who={user.email}
      home="/admin"
      account="/admin/password"
      links={[
        { href: '/admin', label: 'Dashboard' },
        { href: '/admin/review', label: review.length ? `Review (${review.length})` : 'Review' },
        { href: '/admin/jobs', label: 'Jobs' },
        { href: '/admin/brands', label: 'Stores' },
        { href: '/admin/jobs/new', label: 'New job' },
        { href: '/admin/audit', label: 'Audit log' },
      ]}
    >
      {children}
    </Shell>
  );
}
