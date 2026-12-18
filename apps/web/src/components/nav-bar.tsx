'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ThemeToggle } from './theme';

type Props = {
  area: string;
  home: string;
  links: { href: string; label: string }[];
  who: string;
  /** Where the email links to: the page for changing the password. */
  account: string;
  /** Shown next to the name on every screen size, e.g. the credit balance. */
  aside?: ReactNode;
  signOut: () => Promise<void>;
};

function isActive(pathname: string, href: string, home: string): boolean {
  if (href === home) return pathname === home;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The top bar. On phones the links fold into a menu behind a button; from
 * the `md` width up they sit in one row.
 */
export function NavBar({ area, home, links, who, account, aside, signOut }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Close the menu after moving to another page.
  useEffect(() => setOpen(false), [pathname]);

  // The most specific link wins, so /admin/jobs/new marks "New job", not "Jobs".
  const active = links
    .filter((l) => isActive(pathname, l.href, home))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const linkClass = (href: string) =>
    href === active ? 'text-stone-950 font-medium' : 'text-stone-600 hover:text-stone-950';

  return (
    <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <Link href={home} className="shrink-0 font-semibold tracking-tight">
          Suit Motion Studio <span className="font-normal text-stone-500">· {area}</span>
        </Link>

        <nav aria-label="Main" className="hidden gap-5 text-sm md:flex">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={l.href === active ? 'page' : undefined}
              className={linkClass(l.href)}
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-3 text-sm">
          {aside}
          <div className="hidden items-center gap-3 md:flex">
            <ThemeToggle />
            <Link
              href={account}
              className="max-w-48 truncate text-stone-600 hover:text-stone-950 hover:underline"
              title={`${who}: change your password`}
            >
              {who}
            </Link>
            <form action={signOut}>
              <button type="submit" className="text-stone-600 underline hover:text-stone-950">
                Sign out
              </button>
            </form>
          </div>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Close menu' : 'Open menu'}
            className="rounded-md p-2 text-stone-700 hover:bg-stone-100 md:hidden"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              aria-hidden
            >
              {open ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <div id="mobile-menu" className="border-t border-stone-200 bg-white md:hidden">
          <nav aria-label="Main" className="mx-auto flex max-w-6xl flex-col px-2 py-2">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={l.href === active ? 'page' : undefined}
                className={`rounded-md px-3 py-2.5 text-base ${l.href === active ? 'bg-stone-100 font-medium text-stone-950' : 'text-stone-700 hover:bg-stone-50'}`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-stone-200 px-5 py-3 text-sm">
            <Link href={account} className="truncate text-stone-600 underline">
              {who} · Password
            </Link>
            <div className="flex items-center gap-3">
              <ThemeToggle />
              <form action={signOut}>
                <button
                  type="submit"
                  className="rounded-md border border-stone-300 px-3 py-1.5 text-stone-800 hover:bg-stone-100"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
