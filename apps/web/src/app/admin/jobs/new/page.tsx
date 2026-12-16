import { ActionForm } from '@/components/action-form';
import { JobFields } from '@/components/job-parts';
import { ButtonLink, Card, Empty, Field, PageHeader, inputClass } from '@/components/ui';
import { startAdminJob } from '@/server/actions/admin';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'New job' };

export default async function AdminNewJobPage() {
  const { admin } = await requireAdmin();
  const brands = (await admin.brands.list()).filter((b) => b.status === 'active');
  return (
    <>
      <PageHeader
        title="New job for a store"
        subtitle="Uses the store’s credits, like a job the store starts itself."
      />
      <div className="max-w-2xl">
        <Card>
          {brands.length === 0 ? (
            <Empty>
              No active stores yet.{' '}
              <ButtonLink href="/admin/brands" tone="quiet">
                Add a store
              </ButtonLink>
            </Empty>
          ) : (
            <ActionForm
              uploadPhoto
              action={startAdminJob}
              submitLabel="Start the job"
              pendingLabel="Uploading…"
            >
              <Field label="Store">
                <select name="brandId" required className={inputClass}>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.creditBalance} credits)
                    </option>
                  ))}
                </select>
              </Field>
              <JobFields defaultAudience="men" admin />
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
