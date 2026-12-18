import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Field, inputClass } from '@/components/ui';
import { MIN_PASSWORD_LENGTH } from '@/server/auth';
import { resetPassword } from '@/server/actions/auth';

export const metadata = { title: 'Choose a new password' };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const { token, error } = await searchParams;
  if (!token || error) {
    return (
      <>
        <h1 className="mb-2 font-display text-3xl font-semibold">This link does not work</h1>
        <p className="text-sm text-stone-600">
          It has expired or was already used.{' '}
          <Link href="/forgot-password" className="underline">
            Ask for a new one
          </Link>
          .
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="mb-4 font-display text-3xl font-semibold">Choose a new password</h1>
      <ActionForm action={resetPassword} submitLabel="Save password" pendingLabel="Saving…">
        <input type="hidden" name="token" value={token} />
        <Field label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            className={inputClass}
          />
        </Field>
      </ActionForm>
    </>
  );
}
