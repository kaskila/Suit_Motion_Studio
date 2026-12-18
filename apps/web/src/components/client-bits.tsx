'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/**
 * Reloads the page's data every few seconds while a job is running. Paused in a
 * hidden tab, with one reload when it is shown again, and stopped for good after
 * `stopAfterSeconds`: every reload reads the database, which keeps it awake
 * (docs/decisions/0035).
 */
export function AutoRefresh({
  everySeconds = 5,
  stopAfterSeconds,
}: {
  everySeconds?: number;
  stopAfterSeconds?: number;
}) {
  const router = useRouter();
  useEffect(() => {
    const startedAt = Date.now();
    const expired = () => stopAfterSeconds !== undefined && Date.now() - startedAt > stopAfterSeconds * 1000;
    let t: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (t) clearInterval(t);
      t = null;
    };
    const run = () => {
      stop();
      if (expired()) return;
      t = setInterval(() => {
        if (expired()) stop();
        else router.refresh();
      }, everySeconds * 1000);
    };
    const onVisibility = () => {
      if (document.hidden) return stop();
      if (expired()) return;
      router.refresh();
      run();
    };
    if (!document.hidden) run();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [router, everySeconds, stopAfterSeconds]);
  return null;
}

/** Reloads the page's data once. */
export function RefreshButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.refresh()}
      className="rounded-md border border-current/30 px-3 py-1 text-xs font-medium hover:bg-black/5"
    >
      Refresh
    </button>
  );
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
