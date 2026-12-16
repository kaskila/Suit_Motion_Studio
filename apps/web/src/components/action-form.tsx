'use client';

import { useActionState, type ReactNode } from 'react';
import { EMPTY, type ActionState } from './action-state';
import { uploadPhotoField } from './upload-photo';

type Props = {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  pendingLabel?: string;
  children?: ReactNode;
  className?: string;
  /** Style of the submit button. */
  tone?: 'primary' | 'danger' | 'quiet';
  /** Ask before sending, for actions that cannot be undone. */
  confirm?: string;
  /** Upload the `photo` file straight to storage first and send its key instead. */
  uploadPhoto?: boolean;
};

const TONES = {
  primary: 'bg-stone-900 text-white hover:bg-stone-700',
  danger: 'bg-red-700 text-white hover:bg-red-600',
  quiet: 'border border-stone-300 bg-white text-stone-800 hover:bg-stone-100',
} as const;

/** A form that runs a server action and shows its error or success message. */
export function ActionForm({
  action,
  submitLabel,
  pendingLabel,
  children,
  className,
  tone = 'primary',
  confirm,
  uploadPhoto,
}: Props) {
  const [state, run, pending] = useActionState(async (prev: ActionState, form: FormData) => {
    if (uploadPhoto) {
      const error = await uploadPhotoField(form);
      if (error) return { error };
    }
    return action(prev, form);
  }, EMPTY);
  return (
    <form
      action={run}
      className={className ?? 'space-y-4'}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {children}
      {state.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {state.ok}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className={`rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60 ${TONES[tone]}`}
      >
        {pending ? (pendingLabel ?? 'Working…') : submitLabel}
      </button>
    </form>
  );
}
