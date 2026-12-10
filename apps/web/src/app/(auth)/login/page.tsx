import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { authDestination, authLink } from "@/lib/auth-destination";
import { inactivityNotice, registrationEnabled } from "@/lib/env";
import { AuthForm } from "@/components/auth-form";
import { ContactLink, NO_CONTACT_TEXT } from "@/components/contact-link";

export const metadata: Metadata = { title: "Вход" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const destination = authDestination((await searchParams).next);
  if (await getCurrentUser()) redirect(destination);
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <div className="mb-6 flex items-center gap-3">
        <span aria-hidden="true" className="brand-mark">!</span>
        <div>
          <h1 className="text-2xl font-semibold leading-tight">Game of Incidents</h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Тренажёр инцидентов с живыми окружениями
          </p>
        </div>
      </div>
      <AuthForm mode="login" destination={destination} />
      <p className="mt-4 text-sm" style={{ color: "var(--muted)" }}>
        {registrationEnabled() ? <>Нет аккаунта? <Link href={authLink("/register", destination)}>Зарегистрироваться</Link></> : "Аккаунт выдаёт администратор."}
        {" · "}<Link href="/">О платформе</Link>
      </p>
      <p className="mt-3 text-xs" style={{ color: "var(--muted)" }}>
        Если забыл пароль или аккаунт отключён, обратись к администратору. {inactivityNotice()}{" "}
        <ContactLink fallback={NO_CONTACT_TEXT} />
      </p>
    </main>
  );
}
