import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { when } from '@/components/format';
import { AdminJobTable } from '@/components/job-table';
import { Card, Empty, Field, PageHeader, StatusBadge, inputClass } from '@/components/ui';
import { addOwner, changeCredits, resetOwnerPassword, updateBrandSettings } from '@/server/actions/admin';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'Store' };

export default async function BrandPage({ params }: { params: Promise<{ id: string }> }) {
  const { admin } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const brand = await admin.brands.get(id);
  if (!brand) notFound();
  const scope = admin.brand(id);
  const [owners, jobs, ledger] = await Promise.all([
    admin.users.ofBrand(id),
    admin.jobs.list({ brandId: id, limit: 20 }),
    scope.credits.history({ limit: 30 }),
  ]);

  return (
    <>
      <PageHeader
        title={brand.name}
        subtitle={`Joined ${when(brand.createdAt)} · ${brand.locations.map((l) => l.city).join(', ') || 'no location yet'}${brand.whatsapp ? ` · WhatsApp ${brand.whatsapp}` : ''}`}
        actions={<StatusBadge status={brand.status} />}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={`Credits: ${brand.creditBalance}`}>
          <ActionForm action={changeCredits.bind(null, id)} submitLabel="Apply">
            <Field label="Change">
              <select name="kind" className={inputClass}>
                <option value="grant">Add credits (pilot or paid by cash/transfer)</option>
                <option value="adjust">Correction (plus or minus)</option>
              </select>
            </Field>
            <Field label="Credits">
              <input name="amount" type="number" min={-1000} max={1000} required className={inputClass} />
            </Field>
            <Field label="Note" hint="Goes in the ledger, e.g. “Paid K500 by Airtel Money, ref 123”.">
              <input name="note" required minLength={3} maxLength={300} className={inputClass} />
            </Field>
          </ActionForm>
        </Card>
        <Card title="Settings">
          <ActionForm action={updateBrandSettings.bind(null, id)} submitLabel="Save settings">
            <Field label="Status">
              <select name="status" defaultValue={brand.status} className={inputClass}>
                <option value="active">Active</option>
                <option value="suspended">Suspended (no new jobs)</option>
              </select>
            </Field>
            <Field label="Reason for a status change">
              <input name="reason" maxLength={300} className={inputClass} />
            </Field>
            <Field label="Jobs per day">
              <input
                name="dailyJobCap"
                type="number"
                min={0}
                max={500}
                defaultValue={brand.dailyJobCap}
                className={inputClass}
              />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="autoDeliverFlagged"
                defaultChecked={brand.autoDeliverFlagged}
                className="mt-1"
              />
              <span>
                Deliver jobs that fail the last quality check without review
                <span className="block text-xs text-stone-500">Off for pilots: a person looks first.</span>
              </span>
            </label>
          </ActionForm>
        </Card>
        <Card title="Owners">
          {owners.length === 0 ? (
            <p className="mb-4 text-sm text-stone-500">No owner account yet.</p>
          ) : (
            <ul className="mb-4 space-y-3 text-sm">
              {owners.map((o) => (
                <li key={o.id} className="space-y-1">
                  <p>
                    {o.name} · <span className="text-stone-600">{o.email}</span>
                  </p>
                  <ActionForm
                    action={resetOwnerPassword.bind(null, id, o.id)}
                    submitLabel="Reset password"
                    pendingLabel="Resetting…"
                    tone="quiet"
                    className="space-y-2"
                    confirm={`Give ${o.email} a new temporary password? Their current password stops working and they are signed out.`}
                  />
                </li>
              ))}
            </ul>
          )}
          <ActionForm action={addOwner.bind(null, id)} submitLabel="Add owner" tone="quiet">
            <Field label="Name">
              <input name="name" required maxLength={80} className={inputClass} />
            </Field>
            <Field label="Email">
              <input name="email" type="email" required className={inputClass} />
            </Field>
          </ActionForm>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card title="Jobs">
          <AdminJobTable rows={jobs} />
        </Card>
        <Card title="Ledger">
          {ledger.length === 0 ? (
            <Empty>No entries.</Empty>
          ) : (
            <ul className="space-y-2 text-sm">
              {ledger.map((l) => (
                <li key={l.id} className="flex justify-between gap-2">
                  <span>
                    {l.reason.replace('_', ' ')}
                    {l.note && <span className="block text-xs text-stone-500">{l.note}</span>}
                    <span className="block text-xs text-stone-400">{when(l.createdAt)}</span>
                  </span>
                  <span className="text-right">
                    {l.delta > 0 ? `+${l.delta}` : l.delta}
                    <span className="block text-xs text-stone-500">→ {l.balanceAfter}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
