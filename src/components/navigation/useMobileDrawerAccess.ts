'use client';
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Keep keyboard focus inside the mobile navigation; never mutate clinical state. */
export function useMobileDrawerAccess(open: boolean, close?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    if (desktop.matches) { closeRef.current?.(); return; }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Only temporarily disable siblings of this overlay, not unrelated portal roots.
    const overlay = dialog.parentElement;
    const siblings = Array.from(overlay?.parentElement?.children || []).filter((e): e is HTMLElement => e instanceof HTMLElement && e !== overlay);
    const oldInert = siblings.map(e => [e, e.inert] as const);
    siblings.forEach(e => { e.inert = true; });
    const visible = () => Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(e => e.getClientRects().length > 0 && e.tabIndex >= 0 && !e.closest('[inert]'));
    const focusFirst = () => (dialog.querySelector<HTMLElement>('[data-ui05-drawer-close]') || visible()[0] || dialog).focus();
    focusFirst();
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current?.(); return; }
      if (e.key !== 'Tab') return;
      const items = visible();
      if (!items.length) { e.preventDefault(); dialog.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active) || (e.shiftKey && (active === first || active === dialog)) || (!e.shiftKey && active === last)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      }
    };
    const keepFocus = (e: FocusEvent) => { if (e.target instanceof Node && !dialog.contains(e.target)) focusFirst(); };
    const onResize = (e: MediaQueryListEvent) => { if (e.matches) closeRef.current?.(); };
    document.addEventListener('keydown', keydown);
    document.addEventListener('focusin', keepFocus);
    desktop.addEventListener('change', onResize);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('focusin', keepFocus);
      desktop.removeEventListener('change', onResize);
      document.body.style.overflow = previousOverflow;
      oldInert.forEach(([e, value]) => { e.inert = value; });
      if (previousFocus?.isConnected && previousFocus.getClientRects().length) previousFocus.focus();
    };
  }, [open]);
  return ref;
}
