import type { TestRun } from "../schema/types.js";

export function uploadTestRun(
  run: TestRun,
  options: {
    apiUrl: string;
    token: string;
    timeoutMs?: number;
  }
): Promise<{
  accepted: true;
  projectId: string;
  runId: string;
  resultCount: number;
  createdAt: string;
}>;