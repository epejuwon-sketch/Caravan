"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { isActivePath } from "@/components/nav/main-navigation";
import { ACCOUNT_STATUS } from "@/content/site";
import { PRIMARY_NAV } from "@/content/navigation";

export function MobileNavigation() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <div className="xl:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls="mobile-navigation"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-2 rounded-md border border-caravan-line px-3 py-2 text-sm font-medium text-caravan-ink"
      >
        <span aria-hidden="true" className="flex w-4 flex-col gap-1">
          <span className="h-px w-full bg-current" />
          <span className="h-px w-full bg-current" />
          <span className="h-px w-full bg-current" />
        </span>
        {open ? "Close" : "Menu"}
      </button>

      {open ? (
        <div
          id="mobile-navigation"
          className="absolute inset-x-0 top-full z-40 border-b border-caravan-line bg-caravan-black px-6 py-6 shadow-lg shadow-black/40"
        >
          <nav aria-label="Mobile primary">
            <ul className="space-y-1">
              {PRIMARY_NAV.map((item) => {
                const active = isActivePath(item.href, pathname);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={`block rounded-md px-3 py-3 text-base no-underline ${
                        active
                          ? "bg-caravan-graphite text-caravan-gold-bright"
                          : "text-caravan-ink hover:bg-caravan-graphite"
                      }`}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="mt-5 border-t border-caravan-line pt-5">
            <p className="text-xs tracking-[0.16em] text-caravan-muted uppercase">
              {ACCOUNT_STATUS.label}
            </p>
            <div className="mt-3 flex gap-4">
              <Link
                href="/login"
                onClick={() => setOpen(false)}
                className="text-sm font-medium text-caravan-ink no-underline"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                onClick={() => setOpen(false)}
                className="text-sm font-medium text-caravan-muted no-underline"
              >
                Create account
              </Link>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-caravan-muted">
              {ACCOUNT_STATUS.note}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
