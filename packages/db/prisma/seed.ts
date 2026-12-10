// Seeds users and the selected instance scenario directory (default: scenarios/) using the CLI/import loader.
import { readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { enabledChaosSlugs, loadScenarioFolder, lintBundle, resolveScenarioSource, toImportRecord, TUTORIAL_SUFFIX } from "@wom/scenario";
import { upsertImportRecord } from "../src/import";
import { seedAdministrator } from "./seed-admin";

const prisma = new PrismaClient();
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const scenarioSource = resolveScenarioSource(
  repoRoot,
  process.env.WOM_SCENARIOS_DIR,
  process.env.WOM_SCENARIOS_ALLOW_EMPTY === "1",
);
const scenariosDir = scenarioSource.dir;

async function main() {
  // Users: production seeds the administrator from ADMIN_*; the demo account exists only outside production.
  if (process.env.ADMIN_USERNAME && process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const username = process.env.ADMIN_USERNAME.toLowerCase();
    const email = process.env.ADMIN_EMAIL.toLowerCase();
    await seedAdministrator(prisma, username, email, process.env.ADMIN_PASSWORD);
  }
  if (process.env.NODE_ENV !== "production" || process.env.SEED_DEMO_PASSWORD) {
    const demoPassword = process.env.SEED_DEMO_PASSWORD ?? "demo1234";
    if (bcrypt.truncates(demoPassword)) throw new Error("seed: SEED_DEMO_PASSWORD exceeds the bcrypt limit of 72 UTF-8 bytes");
    const passwordHash = await bcrypt.hash(demoPassword, 10);
    await prisma.user.upsert({
      where: { email: "demo@wom.local" },
      update: { passwordHash },
      create: { email: "demo@wom.local", username: "demo", passwordHash, role: "admin" },
    });
    console.log("seed: user demo");
  } else {
    console.log("seed: production, demo user skipped");
  }

  // every folder that is still in the repository, with or without a lint error: a scenario that is merely broken keeps
  // its published version until it is fixed
  const inRepo = new Set<string>();
  const chaosSlugs = enabledChaosSlugs(process.env);
  for (const entry of readdirSync(scenariosDir, { withFileTypes: true })) {
    const dir = path.join(scenariosDir, entry.name);
    if (!entry.isDirectory() || !existsSync(path.join(dir, "scenario.yaml"))) continue;
    const bundle = loadScenarioFolder(dir);
    inRepo.add(bundle.meta.slug);
    inRepo.add(bundle.meta.slug + TUTORIAL_SUFFIX);
    if (bundle.meta.environment?.cluster?.chaosMesh && !chaosSlugs.has(bundle.meta.slug)) {
      // Keep old attempts accessible and never change the visibility of user submissions.
      await prisma.scenario.updateMany({
        where: { source: "seed", authorId: null, isPublished: true, slug: { in: [bundle.meta.slug, bundle.meta.slug + TUTORIAL_SUFFIX] } },
        data: { isPublished: false },
      });
      console.log(`seed: skipping ${entry.name} (Chaos Mesh disabled)`);
      continue;
    }
    const errors = lintBundle(bundle).filter((i) => i.level === "error");
    if (errors.length) {
      console.error(`seed: skipping ${entry.name}: ${errors.map((e) => e.message).join("; ")}`);
      continue;
    }
    const record = toImportRecord(bundle);
    await prisma.$transaction((tx) => upsertImportRecord(tx, record, { source: "seed" }));
    console.log(`seed: scenario ${bundle.meta.slug}`);
  }

  // A scenario deleted or renamed in the repository would otherwise stay in the catalogue with an image nobody builds.
  // Only rows the seed itself created are touched: the ones an admin imported or a moderator published stay.
  // An empty default directory means a bad delivery. An explicitly configured instance directory may intentionally be empty.
  if (inRepo.size || scenarioSource.allowEmpty) {
    const gone = await prisma.scenario.findMany({ where: { source: "seed", authorId: null, isPublished: true, ...(inRepo.size ? { slug: { notIn: [...inRepo] } } : {}) }, select: { slug: true } });
    if (gone.length) {
      await prisma.scenario.updateMany({ where: { slug: { in: gone.map((g) => g.slug) }, source: "seed" }, data: { isPublished: false } });
      console.log(`seed: unpublished, no longer in the selected scenario directory: ${gone.map((g) => g.slug).join(", ")}`);
    }
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
