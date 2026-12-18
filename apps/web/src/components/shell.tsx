import type { ReactNode } from 'react';
import { signOut } from '@/server/actions/auth';
import { NavBar } from './nav-bar';

/** The frame around signed-in pages: the top bar and the page body. */
export function Shell({
  area,
  home,
  links,
  who,
  account,
  aside,
  children,
}: {
  area: string;
  home: string;
  links: { href: string; label: string }[];
  who: string;
  /** The page where the signed-in person changes their password. */
  account: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen">
      <NavBar
        area={area}
        home={home}
        links={links}
        who={who}
        account={account}
        aside={aside}
        signOut={signOut}
      />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}
