"use client";

import { BrandMark } from './BrandMark';
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { APP_NAME, PROJECT_LABEL, PUBLIC_NAV } from "@/lib/constants";
import { cn } from "@/lib/utils";

export function Header() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrollHidden, setScrollHidden] = useState(false);
  const header = useRef<HTMLElement>(null);

  useEffect(() => {
    // Keep native scrolling on every screen and
    // ignore tiny direction changes from touch momentum / browser chrome.
    const position = () => Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
    let previous = position();
    let direction = 0;
    let distance = 0;
    let frame = 0;
    const reset = () => {
      previous = position();
      direction = 0;
      distance = 0;
      setScrollHidden(false);
    };
    const update = () => {
      frame = 0;
      const current = position();
      const delta = current - previous;
      previous = current;
      const keyboardFocus = header.current?.contains(document.activeElement) && document.activeElement?.matches(':focus-visible');
      if (mobileOpen || current <= 24 || keyboardFocus) {
        distance = 0;
        direction = 0;
        setScrollHidden(false);
        return;
      }
      if (!delta) return;
      const nextDirection = Math.sign(delta);
      if (nextDirection !== direction) distance = 0;
      direction = nextDirection;
      distance += Math.abs(delta);
      if (direction > 0 && current > 96 && distance >= 12) {
        setScrollHidden(true);
        distance = 0;
      } else if (direction < 0 && distance >= 8) {
        setScrollHidden(false);
        distance = 0;
      }
    };
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    const initialFrame = requestAnimationFrame(reset);
    window.addEventListener('scroll', scroll, {passive:true});
    window.addEventListener('pageshow', reset);
    window.addEventListener('resize', reset);
    return () => {
      cancelAnimationFrame(initialFrame);
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', scroll);
      window.removeEventListener('pageshow', reset);
      window.removeEventListener('resize', reset);
    };
  }, [pathname, mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [mobileOpen]);

  return (
    <header ref={header} className="site-header fixed top-0 left-0 right-0 z-50" data-menu-open={mobileOpen} data-scroll-hidden={scrollHidden && !mobileOpen}
      onFocusCapture={event => { if (event.target.matches(':focus-visible')) setScrollHidden(false); }}>
      <div className="mx-auto max-w-[1600px] px-5 sm:px-8">
        <nav aria-label="Navigazione principale" className="flex min-h-20 items-center justify-between gap-4">
          <Link href="/" onClick={() => setMobileOpen(false)} className="flex items-center gap-2 group">
            <BrandMark className="h-10 w-10 shrink-0 text-[var(--color-aqua)]" />
            <span className="flex flex-col gap-0.5">
              <span className="text-lg font-medium text-white tracking-tight">{APP_NAME}</span>
              <span className="text-[10px] tracking-[.08em] text-white/75">{PROJECT_LABEL}</span>
            </span>
          </Link>

          <div className="hidden xl:flex items-center gap-1">
            {PUBLIC_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? 'page' : undefined}
                className={cn(
                  "px-3 py-2 border-b text-[13px] transition-colors",
                  pathname === item.href
                    ? "text-white border-sky-200"
                    : "text-white/90 border-transparent hover:text-white hover:border-white/60"
                )}
              >
                {item.label}
              </Link>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <Link href="/login" onClick={() => setMobileOpen(false)} className="text-sm text-white border border-white/45 px-4 py-2.5 hover:bg-white/10 hover:border-white transition-colors">Login</Link>
          <button
            className="xl:hidden text-white p-2"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Menu"
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation"
          >
            {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
          </div>
        </nav>

        {mobileOpen && (
          <div id="mobile-navigation" className="xl:hidden border-t border-white/15 pb-6 max-h-[calc(100dvh-80px)] overflow-y-auto">
            {PUBLIC_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? 'page' : undefined}
                className={cn("block py-3 border-b border-white/10 text-base hover:text-[var(--color-aqua)]",pathname===item.href?'text-[var(--color-aqua)]':'text-white/80')}
                onClick={() => setMobileOpen(false)}
              >
                {item.label}
              </Link>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
