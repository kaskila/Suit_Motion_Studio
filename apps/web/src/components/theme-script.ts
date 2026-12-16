// Plain module (not 'use client'): the root layout needs the script as a string.

export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_KEY = 'theme';

/**
 * Runs in <head> before the page paints, so a dark page never flashes white.
 * A string, because it must work before React loads.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
