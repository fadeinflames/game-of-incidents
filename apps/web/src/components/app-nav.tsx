import Link from "next/link";
import { ContactLink } from "./contact-link";
import { LogoutButton } from "./logout-button";
import { NavHeight } from "./nav-height";
import { NavLinks } from "./nav-links";

export function AppNav({ username, role }: { username: string; role: string }) {
  const links = [
    { href: "/scenarios", label: "Сценарии" },
    { href: "/history", label: "История" },
    { href: "/author", label: "Автору" },
    { href: "/changelog", label: "Что нового" },
    { href: "/install", label: "Установка PWA" },
    ...(role === "admin" ? [{ href: "/admin", label: "Админка" }] : []),
  ];
  return (
    <header data-app-nav className="sticky top-0 z-30 border-b border-line bg-bg">
      <div className="mx-auto grid max-w-6xl grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2 text-sm md:grid-cols-[auto_1fr_auto] md:py-3">
        <Link href="/" className="flex w-fit items-center gap-2 font-semibold text-fg no-underline" title="О платформе">
          <span aria-hidden="true" className="brand-mark">!</span>
          Game of Incidents
        </Link>
        <nav aria-label="Разделы платформы" className="col-span-2 row-start-2 flex flex-wrap items-center gap-x-1 gap-y-1 md:col-span-1 md:col-start-2 md:row-start-1 md:gap-x-4">
          <NavLinks links={links} />
        </nav>
        <div className="col-start-2 row-start-1 flex items-center justify-end gap-3 text-muted md:col-start-3">
          <ContactLink className="hidden text-muted hover:text-fg sm:inline" />
          <span className="hidden max-w-36 truncate lg:inline" title={username}>{username}</span>
          <LogoutButton />
        </div>
      </div>
      <NavHeight />
    </header>
  );
}
