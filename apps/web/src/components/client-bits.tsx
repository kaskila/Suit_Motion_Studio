'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Reloads the page's data every few seconds while a job is running. */
export function AutoRefresh({ everySeconds = 5 }: { everySeconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), everySeconds * 1000);
    return () => clearInterval(t);
  }, [router, everySeconds]);
  return null;
}

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="rounded-md border border-stone-300 bg-white px-3 py-1 text-xs font-medium hover:bg-stone-100"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}
