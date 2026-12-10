import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

export async function seedAdministrator(prisma: PrismaClient, username: string, email: string, password: string) {
  const matches = await prisma.user.findMany({ where: { OR: [{ username }, { email }] }, select: { username: true, role: true } });
  if (matches.length) {
    // A restored admin can have a different email. A regular account must never gain privileges through a name collision.
    if (matches.length !== 1 || matches[0].role !== "admin") {
      throw new Error("seed: ADMIN_USERNAME or ADMIN_EMAIL conflicts with an existing account. Check the bootstrap identity.");
    }
    console.log(`seed: admin ${matches[0].username} already exists (password and e-mail kept)`);
    return;
  }
  if (bcrypt.truncates(password)) throw new Error("seed: ADMIN_PASSWORD exceeds the bcrypt limit of 72 UTF-8 bytes");
  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.user.create({ data: { email, username, passwordHash, role: "admin" } });
  console.log(`seed: admin ${username} created`);
}
