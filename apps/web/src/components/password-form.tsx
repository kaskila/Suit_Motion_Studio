import { ActionForm } from '@/components/action-form';
import { Card, Field, PageHeader, inputClass } from '@/components/ui';
import { changePassword } from '@/server/actions/auth';
import { MIN_PASSWORD_LENGTH } from '@/server/auth';

/** The "change your password" page, for store owners and admins alike (docs/decisions/0038). */
export function ChangePasswordPage({ email }: { email: string }) {
  return (
    <>
      <PageHeader title="Your password" subtitle={`Signed in as ${email}`} />
      <div className="max-w-md">
        <Card title="Change your password">
          <ActionForm action={changePassword} submitLabel="Change password" pendingLabel="Saving…">
            <Field label="Current password" hint="If you were given a temporary password, enter that.">
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                className={inputClass}
              />
            </Field>
            <Field label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
              <input
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={128}
                required
                className={inputClass}
              />
            </Field>
            <Field label="New password again">
              <input
                name="repeatPassword"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={128}
                required
                className={inputClass}
              />
            </Field>
          </ActionForm>
          <p className="mt-4 text-xs text-stone-500">
            Your other devices are signed out when you change it; this one stays signed in.
          </p>
        </Card>
      </div>
    </>
  );
}
