import { AdminJobTable } from '@/components/job-table';
import { Card, PageHeader } from '@/components/ui';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'Review' };

export default async function ReviewPage() {
  const { admin } = await requireAdmin();
  const rows = await admin.jobs.list({ needsReview: true, limit: 100 });
  return (
    <>
      <PageHeader
        title="Waiting for review"
        subtitle="Jobs the platform would not decide alone: a failed or unchecked quality test, an unknown submit, or a refused request. Open one to approve, reject or run it again."
      />
      <Card>
        <AdminJobTable rows={rows} />
      </Card>
    </>
  );
}
