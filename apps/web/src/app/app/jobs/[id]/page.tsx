import { notFound } from 'next/navigation';
import { AutoRefresh } from '@/components/client-bits';
import { when } from '@/components/format';
import { Captions, Outputs, StepProgress } from '@/components/job-parts';
import { Card, PageHeader, StatusBadge } from '@/components/ui';
import { isActive, loadJob } from '@/server/jobs';
import { requireOwner } from '@/server/session';

export const metadata = { title: 'Job' };

export default async function StoreJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { brandId } = await requireOwner();
  const { id } = await params;
  const detail = await loadJob(id, brandId);
  if (!detail) notFound();
  const { job } = detail;
  // A job in review is still being worked on, from the store's side.
  const inReview = job.status === 'needs_review';
  const status = inReview ? 'running' : job.status;

  return (
    <>
      {(isActive(job) || inReview) && <AutoRefresh />}
      <PageHeader
        title={`${job.type === 'video' ? 'Video' : 'Photo'} job`}
        subtitle={`Started ${when(job.createdAt)} · ${job.suitType.replace('_', ' ')} · ${job.audience === 'men' ? 'man' : 'woman'}`}
        actions={<StatusBadge status={status} />}
      />
      {job.status === 'failed' && (
        <p className="mb-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">
          This job could not be finished. Your {job.creditsHeld} credit
          {job.creditsHeld === 1 ? ' was' : 's were'} returned.
        </p>
      )}
      {inReview && (
        <p className="mb-6 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Our team is checking this one by hand before it is delivered. You will get an email.
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
        <Card title="Progress">
          <StepProgress detail={detail} />
        </Card>
        <div className="space-y-6">
          <Card title={job.status === 'delivered' ? 'Your results' : 'Files so far'}>
            <Outputs
              detail={{
                ...detail,
                assets:
                  job.status === 'delivered'
                    ? detail.assets
                    : detail.assets.filter((a) => a.kind === 'source_photo'),
              }}
            />
            {job.status === 'delivered' && (
              <p className="mt-4 text-xs text-stone-500">
                These visuals were made with AI. The captions say so, as the platforms require.
              </p>
            )}
          </Card>
          {job.status === 'delivered' && <Captions captions={detail.captions} />}
        </div>
      </div>
    </>
  );
}
