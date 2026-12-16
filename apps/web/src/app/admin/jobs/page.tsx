import Link from 'next/link';
import { AdminJobTable } from '@/components/job-table';
import { Card, PageHeader } from '@/components/ui';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'Jobs' };

const STATUSES = ['queued', 'running', 'needs_review', 'delivered', 'failed', 'cancelled'] as const;
type Status = (typeof STATUSES)[number];

export default async function AdminJobsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { admin } = await requireAdmin();
  const { status } = await searchParams;
  const filter = STATUSES.includes(status as Status) ? (status as Status) : undefined;
  const rows = await admin.jobs.list({ status: filter, limit: 200 });
  return (
    <>
      <PageHeader title="Jobs" />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {[undefined, ...STATUSES].map((s) => (
          <Link
            key={s ?? 'all'}
            href={s ? `/admin/jobs?status=${s}` : '/admin/jobs'}
            className={`rounded-full px-3 py-1 ${s === filter ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 ring-1 ring-stone-200'}`}
          >
            {s ? s.replace('_', ' ') : 'all'}
          </Link>
        ))}
      </div>
      <Card>
        <AdminJobTable rows={rows} />
      </Card>
    </>
  );
}
