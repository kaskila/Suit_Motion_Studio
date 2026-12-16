import { ActionForm } from '@/components/action-form';
import { Card, Field, PageHeader, inputClass } from '@/components/ui';
import { saveStore } from '@/server/actions/store';
import { requireOwner } from '@/server/session';

export const metadata = { title: 'Store details' };

export default async function StorePage() {
  const { brand } = await requireOwner();
  const b = (await brand.brand.get())!;
  return (
    <>
      <PageHeader
        title="Store details"
        subtitle="Used in captions: your name, where to find you and how to reach you."
      />
      <div className="max-w-2xl">
        <Card>
          <ActionForm action={saveStore} submitLabel="Save">
            <Field label="Store name">
              <input name="name" defaultValue={b.name} required maxLength={80} className={inputClass} />
            </Field>
            <Field label="WhatsApp number" hint="Shown in captions so customers can message you.">
              <input
                name="whatsapp"
                defaultValue={b.whatsapp ?? ''}
                placeholder="+260 97 1234567"
                className={inputClass}
              />
            </Field>
            <Field label="Locations" hint="One per line: name, city. For example: Main store, Lusaka">
              <textarea
                name="locations"
                rows={3}
                defaultValue={b.locations.map((l) => `${l.label}, ${l.city}`).join('\n')}
                className={inputClass}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Usual model">
                <select name="defaultAudience" defaultValue={b.defaultAudience} className={inputClass}>
                  <option value="men">Man</option>
                  <option value="women">Woman</option>
                </select>
              </Field>
              <Field label="Main colour">
                <input
                  name="primary"
                  type="color"
                  defaultValue={b.colours.primary ?? '#1c1917'}
                  className="h-10 w-full"
                />
              </Field>
              <Field label="Second colour">
                <input
                  name="secondary"
                  type="color"
                  defaultValue={b.colours.secondary ?? '#d6d3d1'}
                  className="h-10 w-full"
                />
              </Field>
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
