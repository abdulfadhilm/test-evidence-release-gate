import type { RunProvenance } from "./types.js";

export function createProvenanceFromEnvironment(
  env?: Record<string, string | undefined>,
  platform?: string
): RunProvenance;

export const PROVENANCE_PROVIDERS: ReadonlySet<RunProvenance["provider"]>;
export const PROVENANCE_TRIGGERS: ReadonlySet<NonNullable<RunProvenance["trigger"]>>;
