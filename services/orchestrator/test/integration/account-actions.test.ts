import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@wom/db";
import { createSession } from "../../../../apps/web/src/lib/auth";
import { storeSubmission } from "../../../../apps/web/src/lib/submissions";

const cookie = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ set: cookie }) }));

describe.skipIf(!process.env.DATABASE_URL)("account transactions", () => {
  const prefix = `test-account-${randomUUID()}`;
  const account = (suffix: string) => prisma.user.create({ data: { username: prefix + suffix, passwordHash: "old" } });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { username: { startsWith: prefix } } });
    await prisma.$disconnect();
  });

  it("issues a cookie only for the enabled account with the checked password hash", async () => {
    const user = await account("-login");
    expect(await createSession(user)).toBe(true);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: "new" } });
    expect(await createSession(user)).toBe(false);
    await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    expect(await createSession({ id: user.id, passwordHash: "new" })).toBe(false);
    expect(cookie).toHaveBeenCalledTimes(1);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it.each(["", "-tutorial"])("reserves overlapping slugs during concurrent uploads (%s) and keeps a running test", async (suffix) => {
    const users = await Promise.all([account(suffix + "-a"), account(suffix + "-b")]);
    const slug = prefix + (suffix ? "-guided" : "-normal");
    const upload = { title: "Account test", archive: Buffer.from("fixture") };
    const results = await Promise.all(users.map((u, i) => storeSubmission(u.id, { ...upload, slug: i ? slug + suffix : slug, status: "UPLOADED" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.status === 409)).toHaveLength(1);
    const stored = await prisma.scenarioSubmission.findFirstOrThrow({ where: { slug: { in: [slug, slug + suffix] } } });
    await prisma.scenarioSubmission.update({ where: { id: stored.id }, data: { status: "TESTING" } });
    expect(await storeSubmission(stored.authorId, { ...upload, slug: stored.slug, status: "UPLOADED" })).toMatchObject({ ok: false, status: 409 });
    expect(await prisma.scenarioSubmission.count({ where: { id: stored.id, status: "TESTING" } })).toBe(1);
  });
});
