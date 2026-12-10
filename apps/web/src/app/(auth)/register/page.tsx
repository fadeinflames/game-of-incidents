import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { authDestination, authLink } from "@/lib/auth-destination";
import { inactivityNotice, registrationEnabled } from "@/lib/env";
import { AuthForm } from "@/components/auth-form";
import { ContactLink, NO_CONTACT_TEXT } from "@/components/contact-link";

export const metadata: Metadata = { title: "Регистрация" };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const destination = authDestination((await searchParams).next);
  if (await getCurrentUser()) redirect(destination);
  if (!registrationEnabled()) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
        <h1 className="mb-2 text-2xl font-bold">Регистрация закрыта</h1>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          Аккаунты выдаёт администратор. <Link href={authLink("/login", destination)}>Войти</Link> <ContactLink fallback={NO_CONTACT_TEXT} />
        </p>
      </main>
    );
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <div className="mb-6 flex items-center gap-3">
        <span aria-hidden="true" className="brand-mark">!</span>
        <div>
          <h1 className="text-2xl font-semibold leading-tight">Регистрация</h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Логин и пароль, почта не нужна
          </p>
        </div>
      </div>
      <AuthForm mode="register" destination={destination} />
      <p className="mt-4 text-sm" style={{ color: "var(--muted)" }}>
        Уже есть аккаунт? <Link href={authLink("/login", destination)}>Войти</Link> · <Link href="/">О платформе</Link>
      </p>
      <p className="mt-2 text-xs" style={{ color: "var(--muted)" }}>
        {inactivityNotice()} Для восстановления доступа обратись к администратору. <ContactLink fallback={NO_CONTACT_TEXT} />
      </p>
    </main>
  );
}
