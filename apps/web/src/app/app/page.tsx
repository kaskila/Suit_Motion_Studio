import Link from 'next/link';
import { when } from '@/components/format';
import { ButtonLink, Card, Empty, PageHeader, StatusBadge } from '@/components/ui';
import { requireOwner } from '@/server/session';

export const metadata = { title: 'Jobs' };

const STORE_STATUS: Record<string, string> = { needs_review: 'running' };

export default async function JobsPage() {
  const { brand } = await requireOwner();
  const jobs = await brand.jobs.list({ limit: 50 });
  return (
    <>
      <PageHeader title="Jobs" actions={<ButtonLink href="/app/new">New job</ButtonLink>} />
      <Card>
        {jobs.length === 0 ? (
          <Empty>
            No jobs yet.{' '}
            <Link href="/app/new" className="underline">
              Start your first one
            </Link>
            .
          </Empty>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-stone-500">
              <tr>
                <th className="py-2">Started</th>
                <th className="py-2">Type</th>
                <th className="py-2">Suit</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2">
                    <Link href={`/app/jobs/${j.id}`} className="underline">
                      {when(j.createdAt)}
                    </Link>
                  </td>
                  <td className="py-2 capitalize">{j.type}</td>
                  <td className="py-2">{j.suitType.replace('_', ' ')}</td>
                  <td className="py-2">
                    {/* A job waiting for our review is still "in progress" to the store. */}
                    <StatusBadge status={STORE_STATUS[j.status] ?? j.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
