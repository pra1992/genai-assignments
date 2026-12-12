import { connectDatabase, disconnectDatabase, getDatabase } from "../../../config/database";
import { env } from "../../../config/env";
import { AlgorithmResumeParser } from "../../ingestion/services/AlgorithmResumeParser";
import { sanitizeRole } from "./candidateMapper";

/**
 * Backfills null/invalid role, company, totalExperience and skills from the stored rawText.
 * Embeddings are untouched, so no OpenAI calls are made.
 * Usage: npm run build; npm run backfill [-- --apply]   (dry run unless --apply is passed)
 */
const validCompany = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= 100 && /^[\p{L}\p{N}]/u.test(text) ? text : null;
};

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  await connectDatabase();
  const database = getDatabase();
  if (!database) throw new Error("MongoDB is not connected");
  const collection = database.collection(env.mongodbCollectionName);
  const parser = new AlgorithmResumeParser();
  let scanned = 0;
  let updated = 0;

  const cursor = collection.find({}, {
    projection: { rawText: 1, role: 1, company: 1, totalExperience: 1, skills: 1 }
  });
  for await (const doc of cursor) {
    scanned += 1;
    if (typeof doc.rawText !== "string" || !doc.rawText.trim()) continue;
    const parsed = parser.parseResume(doc.rawText);
    const set: Record<string, unknown> = {};

    if (!sanitizeRole(doc.role)) {
      const role = sanitizeRole(parsed.role);
      if (role) set.role = role;
    }
    if (!validCompany(doc.company)) {
      const company = validCompany(parsed.company);
      if (company) set.company = company;
    }
    if (typeof doc.totalExperience !== "number" && typeof parsed.totalExperience === "number") {
      set.totalExperience = parsed.totalExperience;
    }
    if ((!Array.isArray(doc.skills) || doc.skills.length === 0) && parsed.skills.length > 0) {
      set.skills = parsed.skills;
    }

    if (Object.keys(set).length === 0) continue;
    updated += 1;
    console.log(JSON.stringify({ id: doc._id.toString(), fields: Object.keys(set), applied: apply }));
    if (apply) await collection.updateOne({ _id: doc._id }, { $set: set });
  }
  console.log(JSON.stringify({ scanned, updated, mode: apply ? "applied" : "dry-run" }));
  await disconnectDatabase();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
