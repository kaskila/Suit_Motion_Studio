import { notFound } from 'next/navigation';
import { AutoRefresh, RefreshButton } from '@/components/client-bits';
import { when } from '@/components/format';
import { Captions, Outputs, StepProgress, ThreeDPhoto } from '@/components/job-parts';
import { Card, PageHeader, StatusBadge } from '@/components/ui';
import { makeStoreThreeD } from '@/server/actions/store';
import { isActive, loadJob, threeDState } from '@/server/jobs';
import { requireOwner } from '@/server/session';
import { wakeWorker } from '@/server/wake';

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
  const threeD = threeDState(detail);
  // Backup for a lost wake call: unfinished work starts when someone looks at it.
  if (isActive(job) || threeD === 'making') wakeWorker();

  return (
    <>
      {(isActive(job) || threeD === 'making') && <AutoRefresh />}
      {/* Review can take hours: check now and then, and stop after 10 minutes. */}
      {inReview && <AutoRefresh everySeconds={60} stopAfterSeconds={600} />}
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
          Our team is checking this one by hand before it is delivered. You will get an email.{' '}
          <RefreshButton />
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
          <ThreeDPhoto state={threeD} action={makeStoreThreeD.bind(null, job.id)} />
          {job.status === 'delivered' && <Captions captions={detail.captions} />}
        </div>
      </div>
    </>
  );
}
