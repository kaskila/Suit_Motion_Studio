import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Field, inputClass } from '@/components/ui';
import { requestReset } from '@/server/actions/auth';

export const metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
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
