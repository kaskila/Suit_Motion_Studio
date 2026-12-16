import Link from 'next/link';
import type { Job } from '@sms/db';
import { usd, when } from './format';
import { Empty, StatusBadge } from './ui';

export function AdminJobTable({ rows }: { rows: { job: Job; brandName: string }[] }) {
  if (rows.length === 0) return <Empty>No jobs.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-stone-500">
          <tr>
            <th className="py-2 pr-4">Started</th>
            <th className="py-2 pr-4">Store</th>
            <th className="py-2 pr-4">Type</th>
            <th className="py-2 pr-4">Status</th>
            <th className="py-2 pr-4">Step</th>
            <th className="py-2 pr-4 text-right">Cost</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {rows.map(({ job, brandName }) => (
            <tr key={job.id}>
              <td className="py-2 pr-4">
                <Link href={`/admin/jobs/${job.id}`} className="underline">
                  {when(job.createdAt)}
                </Link>
              </td>
              <td className="py-2 pr-4">{brandName}</td>
              <td className="py-2 pr-4 capitalize">
                {job.type}
                {job.directImage ? ' (direct)' : ''}
              </td>
              <td className="py-2 pr-4">
                <StatusBadge status={job.status} />
                {job.reviewReason && (
                  <span className="ml-2 text-xs text-amber-800">{job.reviewReason.replace('_', ' ')}</span>
                )}
              </td>
              <td className="py-2 pr-4 font-mono text-xs">{job.currentStep ?? '—'}</td>
              <td className="py-2 pr-4 text-right">{usd(job.costUsdMicros)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
