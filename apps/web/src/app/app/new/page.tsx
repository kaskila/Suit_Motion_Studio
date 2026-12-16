import { ActionForm } from '@/components/action-form';
import { JobFields } from '@/components/job-parts';
import { Card, PageHeader } from '@/components/ui';
import { startStoreJob } from '@/server/actions/store';
import { requireOwner } from '@/server/session';

export const metadata = { title: 'New job' };

export default async function NewJobPage() {
  const { brand } = await requireOwner();
  const b = await brand.brand.get();
  return (
    <>
      <PageHeader
        title="New job"
        subtitle="Upload one photo of the suit. We make a model photo checked against yours, and captions for five platforms. A video takes about 10 minutes."
      />
      <div className="max-w-2xl">
        <Card>
          <ActionForm
            uploadPhoto
            action={startStoreJob}
            submitLabel="Start the job"
            pendingLabel="Uploading…"
          >
            <JobFields defaultAudience={b?.defaultAudience ?? 'men'} />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
