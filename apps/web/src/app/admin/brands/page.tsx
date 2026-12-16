import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { when } from '@/components/format';
import { Card, Empty, Field, PageHeader, StatusBadge, inputClass } from '@/components/ui';
import { createBrand } from '@/server/actions/admin';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'Stores' };

export default async function BrandsPage() {
  const { admin } = await requireAdmin();
  const brands = await admin.brands.list();
  return (
    <>
      <PageHeader title="Stores" subtitle="Stores can sign up themselves, or you add a pilot store here." />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          {brands.length === 0 ? (
            <Empty>No stores yet.</Empty>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-stone-500">
                <tr>
                  <th className="py-2">Store</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Credits</th>
                  <th className="py-2 text-right">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {brands.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2">
                      <Link href={`/admin/brands/${b.id}`} className="underline">
                        {b.name}
                      </Link>
                    </td>
                    <td className="py-2">
                      <StatusBadge status={b.status} />
                    </td>
                    <td className="py-2 text-right">{b.creditBalance}</td>
                    <td className="py-2 text-right text-stone-500">{when(b.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Add a pilot store">
          <ActionForm action={createBrand} submitLabel="Add store">
            <Field label="Store name">
              <input name="name" required maxLength={80} className={inputClass} />
            </Field>
            <Field label="Free pilot credits">
              <input
                name="credits"
                type="number"
                min={0}
                max={1000}
                defaultValue={20}
                className={inputClass}
              />
            </Field>
            <Field label="Owner’s name" hint="Optional: makes a sign-in for the owner.">
              <input name="ownerName" maxLength={80} className={inputClass} />
            </Field>
            <Field label="Owner’s email" hint="You get a temporary password to pass on.">
              <input name="ownerEmail" type="email" className={inputClass} />
            </Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
