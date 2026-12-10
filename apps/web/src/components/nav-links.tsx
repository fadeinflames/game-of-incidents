"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** section links of the app header; the current section is highlighted and marked with aria-current */
export function NavLinks({ links }: { links: { href: string; label: string }[] }) {
  const pathname = usePathname();
  return (
    <>
      {links.map((l) => {
        const active = pathname === l.href || pathname.startsWith(l.href + "/");
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={
              "whitespace-nowrap rounded-md px-1.5 py-1 transition-colors sm:px-2.5 " +
              (active ? "bg-[var(--panel-2)] text-fg underline decoration-accent underline-offset-4" : "text-muted no-underline hover:bg-white/5 hover:text-fg")
            }
          >
            {l.label}
          </Link>
        );
      })}
    </>
  );
}
