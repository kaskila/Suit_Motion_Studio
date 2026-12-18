import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { Field, inputClass } from '@/components/ui';
import { signIn } from '@/server/actions/auth';
import { currentUser, homeFor } from '@/server/session';

export const metadata = { title: 'Sign in' };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  const user = await currentUser();
  if (user) redirect(homeFor(user));
  const { reset } = await searchParams;
  return (
    <>
      <h1 className="mb-4 font-display text-3xl font-semibold">Sign in</h1>
      {reset && (
        <p className="mb-4 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Password changed. Sign in with the new one.
        </p>
      )}
      <ActionForm action={signIn} submitLabel="Sign in" pendingLabel="Signing in…">
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
        <Field label="Password">
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className={inputClass}
          />
        </Field>
      </ActionForm>
      <div className="mt-6 space-y-1 text-sm text-stone-600">
        <p>
          New store?{' '}
          <Link href="/sign-up" className="font-medium text-stone-900 underline">
            Create an account
          </Link>
        </p>
        <p>
          <Link href="/forgot-password" className="underline">
            Forgot your password?
          </Link>
        </p>
      </div>
    </>
  );
}
