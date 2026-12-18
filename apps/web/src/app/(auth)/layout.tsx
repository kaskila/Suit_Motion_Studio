import { Cormorant_Garamond } from 'next/font/google';
import type { ReactNode } from 'react';
import { AtelierPanel } from '@/components/atelier';
import { ThemeToggle } from '@/components/theme';

/** The serif for the atelier and the form headings; self-hosted by Next at build time. */
const display = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
  display: 'swap',
});

/**
 * Sign in, sign up and password pages: the atelier artwork beside the form.
 * On a phone the artwork shrinks to a band above the form.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main
      className={`${display.variable} grid min-h-screen grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]`}
    >
      <AtelierPanel />
      <section className="relative flex items-center justify-center bg-stone-50 px-4 pb-12 pt-20 sm:px-8 lg:py-12">
        <div className="absolute right-4 top-4">
          <ThemeToggle />
        </div>
        <div className="atelier-rise w-full max-w-sm" style={{ animationDelay: '0.15s' }}>
          <div className="stitched rounded-xl border border-stone-200 bg-white p-8 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_18px_40px_-18px_rgb(28_25_23/0.35)]">
            {children}
          </div>
          <p className="mt-6 text-center text-xs tracking-wide text-stone-500">
            Model photos, films and captions from one suit photo.
          </p>
        </div>
      </section>
    </main>
  );
}
