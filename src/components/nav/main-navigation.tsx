"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { PRIMARY_NAV } from "@/content/navigation";

export function isActivePath(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/who-we-serve") {
    return pathname === "/who-we-serve" || pathname.startsWith("/for-");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function MainNavigation() {
  const pathname = usePathname();

  return (
    <nav aria-label="Primary" className="hidden lg:block">
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        {PRIMARY_NAV.map((item) => {
          const active = isActivePath(item.href, pathname);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`no-underline transition-colors hover:text-caravan-gold-bright ${
                  active ? "text-caravan-gold-bright" : "text-caravan-muted"
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
