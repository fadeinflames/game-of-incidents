// Environment switches read in more than one place (API routes and pages).

/** public registration is open unless REGISTRATION_ENABLED=false */
export const registrationEnabled = () => (process.env.REGISTRATION_ENABLED ?? "true").toLowerCase() !== "false";

export function inactivityNotice(): string {
  const days = Number(process.env.INACTIVE_ACCOUNT_DAYS || 7);
  if (!(days > 0) || !Number.isFinite(days)) return "";
  const unit = new Intl.NumberFormat("ru", { style: "unit", unit: "day", unitDisplay: "long" }).format(days);
  return `Обычный аккаунт отключается автоматически через ${unit} без активности.`;
}
