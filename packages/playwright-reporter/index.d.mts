import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult
} from "@playwright/test/reporter";

export type TestEvidenceReleaseGateReporterOptions = {
  outputFile?: string;
};

declare class TestEvidenceReleaseGateReporter implements Reporter {
  constructor(options?: TestEvidenceReleaseGateReporterOptions);
  onBegin(config: FullConfig, suite: Suite): void;
  onTestEnd(test: TestCase, result: TestResult): void;
  onEnd(result: FullResult): Promise<{ status: FullResult["status"] } | void>;
}

export default TestEvidenceReleaseGateReporter;
