import { createHash } from "node:crypto";
import path from "node:path";

export function normalizeProjectName(name) {
  if (typeof name !== "string" || name.trim().length === 0) {
    return "default";
  }

  return name.trim();
}
export function createStableTestId(
  projectName,
  relativeFile,
  titlePath,
  occurrence = 0
) {
  if (!Number.isSafeInteger(occurrence) || occurrence < 0) {
    throw new Error("Test identity occurrence must be a non-negative integer.");
  }

  const normalizedFile = path.posix
    .normalize(relativeFile.replace(/\\/g, "/"))
    .replace(/^\.\//, "");

  const identityParts = [projectName, normalizedFile, titlePath];

  if (occurrence > 0) {
    identityParts.push(occurrence);
  }

  return createHash("sha256")
    .update(JSON.stringify(identityParts))
    .digest("hex");
}