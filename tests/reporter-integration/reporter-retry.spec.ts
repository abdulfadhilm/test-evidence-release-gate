import { expect, test } from "@playwright/test";

test("Test Evidence Release Gate preserves failed retry evidence", async ({}, testInfo) => {
  test.skip(
    testInfo.project.retries < 1,
    "This integration test requires at least one configured retry."
  );

  if (testInfo.retry === 0) {
    throw new Error("Intentional first-attempt failure to verify retry evidence.");
  }

  expect(testInfo.retry).toBe(1);
});