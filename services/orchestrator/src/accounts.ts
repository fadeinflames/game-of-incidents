// Account hygiene (owner decision 2026-09-30): accounts with no activity for INACTIVE_ACCOUNT_DAYS (7) are disabled.
// Activity = any authenticated request (web bumps lastLoginAt at most hourly), not only a password login.
// Disabled users cannot log in and their browser sessions stop working at once (web checks disabledAt on every request).
import type { PrismaClient } from "@wom/db";
import { logger } from "./logger";

export class AccountJanitor {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private prisma: PrismaClient,
    private opts: { inactiveDays: number; intervalMs?: number; now?: () => Date },
  ) {}

  start() {
    if (this.opts.inactiveDays <= 0) return;
    void this.runSafe();
    this.timer = setInterval(() => void this.runSafe(), this.opts.intervalMs ?? 6 * 60 * 60 * 1000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private async runSafe() {
    try {
      const n = await this.run();
      if (n) logger.info({ disabled: n, inactiveDays: this.opts.inactiveDays }, "inactive accounts disabled");
    } catch (err) {
      logger.error({ err }, "account janitor failed");
    }
  }

  /** disables non-admin accounts whose last login (or creation, if they never logged in) is older than the threshold */
  async run(): Promise<number> {
    if (this.opts.inactiveDays <= 0) return 0;
    const now = this.opts.now?.() ?? new Date();
    const cutoff = new Date(now.getTime() - this.opts.inactiveDays * 24 * 60 * 60 * 1000);
    return this.prisma.$transaction(async (tx) => {
      // A login or promotion may have made a user active while the update waited for its row lock.
      const disabled = await tx.user.updateManyAndReturn({
        where: {
          disabledAt: null,
          role: { not: "admin" },
          OR: [{ lastLoginAt: { lt: cutoff } }, { lastLoginAt: null, createdAt: { lt: cutoff } }],
        },
        data: { disabledAt: now },
        select: { id: true },
      });
      if (disabled.length) await tx.session.deleteMany({ where: { userId: { in: disabled.map((u) => u.id) } } });
      return disabled.length;
    });
  }
}
