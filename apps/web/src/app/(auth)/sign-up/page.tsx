import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { Field, inputClass } from '@/components/ui';
import { MIN_PASSWORD_LENGTH } from '@/server/auth';
import { signUp } from '@/server/actions/auth';
import { currentUser, homeFor } from '@/server/session';

export const metadata = { title: 'Create an account' };

export default async function SignUpPage() {
  const user = await currentUser();
  if (user) redirect(homeFor(user));
  return (
    <>
      <h1 className="mb-1 font-display text-3xl font-semibold">Create your store account</h1>
      <p className="mb-4 text-sm text-stone-600">You can start jobs once credits are added to your store.</p>
      <ActionForm action={signUp} submitLabel="Create account" pendingLabel="Creating…">
        <Field label="Store name">
          <input name="storeName" required maxLength={80} className={inputClass} />
        </Field>
        <Field label="Your name">
          <input name="name" autoComplete="name" required className={inputClass} />
        </Field>
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
        <Field label="Password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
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
      <p className="mt-6 text-sm text-stone-600">
        Already have an account?{' '}
        <Link href="/sign-in" className="font-medium text-stone-900 underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
