import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { describe, expect, it, vi } from "vitest";
import { seedAdministrator } from "../../../packages/db/prisma/seed-admin";

function bootstrap(matches: { username: string; role: string }[]) {
  const user = { findMany: vi.fn(async () => matches), create: vi.fn() };
  return { user, run: () => seedAdministrator({ user } as unknown as PrismaClient, "admin", "admin@example.test", "test password") };
}

describe("administrator bootstrap", () => {
  it("creates an administrator with a hashed password on a fresh database", async () => {
    const { user, run } = bootstrap([]);
    await run();
    const { data } = user.create.mock.calls[0][0];
    expect(data).toMatchObject({ username: "admin", email: "admin@example.test", role: "admin" });
    expect(await bcrypt.compare("test password", data.passwordHash)).toBe(true);
  });

  it("keeps the credentials of an existing administrator", async () => {
    const { user, run } = bootstrap([{ username: "restored", role: "admin" }]);
    await run();
    expect(user.create).not.toHaveBeenCalled();
  });

  it.each([
    [{ username: "admin", role: "user" }],
    [{ username: "admin", role: "admin" }, { username: "other", role: "user" }],
  ])("refuses a bootstrap identity collision", async (...matches) => {
    const { user, run } = bootstrap(matches);
    await expect(run()).rejects.toThrow(/conflicts with an existing account/);
    expect(user.create).not.toHaveBeenCalled();
  });
});
