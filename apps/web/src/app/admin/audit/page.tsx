import Link from 'next/link';
import { when } from '@/components/format';
import { Card, Empty, PageHeader } from '@/components/ui';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'Audit log' };

export default async function AuditPage() {
  const { admin } = await requireAdmin();
  const rows = await admin.auditLog({ limit: 200 });
  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Every admin change: credits, store settings, owners and job decisions."
      />
      <Card>
        {rows.length === 0 ? (
          <Empty>Nothing yet.</Empty>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-stone-500">
              <tr>
                <th className="py-2 pr-4">When</th>
                <th className="py-2 pr-4">Who</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map(({ entry, actorEmail }) => (
                <tr key={entry.id} className="align-top">
                  <td className="py-2 pr-4 whitespace-nowrap">{when(entry.createdAt)}</td>
                  <td className="py-2 pr-4">{actorEmail ?? '—'}</td>
                  <td className="py-2 pr-4 font-mono text-xs">
                    {entry.targetType === 'job' ? (
                      <Link href={`/admin/jobs/${entry.targetId}`} className="underline">
                        {entry.action}
                      </Link>
                    ) : entry.targetType === 'brand' ? (
                      <Link href={`/admin/brands/${entry.targetId}`} className="underline">
                        {entry.action}
                      </Link>
                    ) : (
                      entry.action
                    )}
                  </td>
                  <td className="py-2 font-mono text-xs text-stone-600">{JSON.stringify(entry.data)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
