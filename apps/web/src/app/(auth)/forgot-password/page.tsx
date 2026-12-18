import Link from 'next/link';
import { connection } from 'next/server';
import { ActionForm } from '@/components/action-form';
import { Field, inputClass } from '@/components/ui';
import { requestReset } from '@/server/actions/auth';
import { emailEnabled } from '@/server/services';

export const metadata = { title: 'Forgot password' };

export default async function ForgotPasswordPage() {
  // Read the settings when the page is asked for, not when the site is built.
  await connection();
  // Without email, reset links cannot be sent: the admin gives a temporary password instead (0038).
  if (!emailEnabled()) {
    return (
      <>
        <h1 className="mb-2 font-display text-3xl font-semibold">Forgot your password?</h1>
        <p className="text-sm text-stone-600">
          Contact Suit Motion Studio. We will check it is you and give you a temporary password. Sign in with
          it, then click your email at the top of the page to choose a new one.
        </p>
        <p className="mt-6 text-sm">
          <Link href="/sign-in" className="underline">
            Back to sign in
          </Link>
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="mb-1 font-display text-3xl font-semibold">Forgot your password?</h1>
      <p className="mb-4 text-sm text-stone-600">We will email you a link to choose a new one.</p>
      <ActionForm action={requestReset} submitLabel="Send the link" pendingLabel="Sending…">
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
      </ActionForm>
      <p className="mt-6 text-sm">
        <Link href="/sign-in" className="underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
