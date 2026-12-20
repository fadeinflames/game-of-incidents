import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export { Prisma, PrismaClient, SessionStatus, SubmissionStatus, Difficulty } from "@prisma/client";
export type * from "@prisma/client";
export type { Criterion, GraderResult, PlayerSession, PlayerSessionOf } from "./contract";
