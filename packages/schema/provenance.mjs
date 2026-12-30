const PROVIDERS = new Set([
  "local",
  "github-actions",
  "gitlab-ci",
  "jenkins",
  "circleci",
  "azure-pipelines",
  "buildkite",
  "other"
]);

const TRIGGERS = new Set([
  "push",
  "pull_request",
  "merge_request",
  "schedule",
  "manual",
  "workflow_dispatch",
  "unknown"
]);

function first(...values) {
  return values.find(value => typeof value === "string" && value.trim())?.trim();
}

function safeHttpsUrl(value) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
      return undefined;
    }
    return url.toString().replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

function triggerFrom(value) {
  const trigger = (value || "").toLowerCase();
  if (["push", "pull_request", "merge_request", "schedule", "manual", "workflow_dispatch"].includes(trigger)) {
    return trigger;
  }
  if (trigger === "pull_request_target") return "pull_request";
  if (trigger === "merge_request_event") return "merge_request";
  if (["web", "api", "user"].includes(trigger)) return "manual";
  if (["pullrequest"].includes(trigger)) return "pull_request";
  if (["timer"].includes(trigger)) return "schedule";
  return "unknown";
}

function clean(value, max = 256) {
  if (typeof value !== "string") return undefined;
  const result = value.trim();
  if (!result || result.length > max || /[\r\n\0]/.test(result)) return undefined;
  return result;
}

function build(provider, values) {
  const provenance = { provider };
  for (const [key, value] of Object.entries(values)) {
    if (key === "repositoryUrl" || key === "runUrl") {
      const safe = safeHttpsUrl(value);
      if (safe) provenance[key] = safe;
      continue;
    }
    if (key === "trigger") {
      provenance.trigger = triggerFrom(value);
      continue;
    }
    const safe = clean(value, key === "workflow" || key === "job" ? 512 : 256);
    if (safe) provenance[key] = safe;
  }
  return provenance;
}

export function createProvenanceFromEnvironment(env = {}, platform = "unknown") {
  const environment = first(env.TEST_EVIDENCE_RELEASE_GATE_ENVIRONMENT, env.CI_ENVIRONMENT_NAME);
  const runner = first(env.RUNNER_OS, env.CI_RUNNER_DESCRIPTION, env.AGENT_OS, platform);

  if (env.GITHUB_ACTIONS === "true") {
    const repository = clean(env.GITHUB_REPOSITORY);
    const server = safeHttpsUrl(env.GITHUB_SERVER_URL || "https://github.com");
    const repositoryUrl = repository && server ? `${server}/${repository}` : undefined;
    const runId = clean(env.GITHUB_RUN_ID);
    return build("github-actions", {
      repository,
      repositoryUrl,
      workflow: env.GITHUB_WORKFLOW,
      job: env.GITHUB_JOB,
      runUrl: repositoryUrl && runId ? `${repositoryUrl}/actions/runs/${runId}` : undefined,
      actor: env.GITHUB_ACTOR,
      environment,
      runner,
      trigger: env.GITHUB_EVENT_NAME,
      runNumber: env.GITHUB_RUN_NUMBER
    });
  }

  if (env.GITLAB_CI === "true") {
    return build("gitlab-ci", {
      repository: env.CI_PROJECT_PATH,
      repositoryUrl: env.CI_PROJECT_URL,
      workflow: env.CI_PIPELINE_NAME,
      job: env.CI_JOB_NAME,
      runUrl: env.CI_PIPELINE_URL,
      actor: env.GITLAB_USER_LOGIN,
      environment,
      runner,
      trigger: env.CI_PIPELINE_SOURCE,
      runNumber: env.CI_PIPELINE_IID || env.CI_PIPELINE_ID
    });
  }

  if (env.JENKINS_URL || env.BUILD_URL) {
    const repositoryUrl = safeHttpsUrl(env.GIT_URL);
    const repository = repositoryUrl
      ? new URL(repositoryUrl).pathname.replace(/^\//, "").replace(/\.git$/, "")
      : undefined;
    return build("jenkins", {
      repository,
      repositoryUrl,
      workflow: env.JOB_NAME,
      job: env.JOB_NAME,
      runUrl: env.BUILD_URL,
      actor: env.BUILD_USER_ID,
      environment,
      runner,
      trigger: env.CHANGE_ID ? "pull_request" : "unknown",
      runNumber: env.BUILD_NUMBER
    });
  }

  if (env.CIRCLECI === "true") {
    return build("circleci", {
      repositoryUrl: env.CIRCLE_REPOSITORY_URL,
      workflow: env.CIRCLE_WORKFLOW_ID,
      job: env.CIRCLE_JOB,
      runUrl: env.CIRCLE_BUILD_URL,
      actor: env.CIRCLE_USERNAME,
      environment,
      runner,
      trigger: env.CIRCLE_PULL_REQUEST ? "pull_request" : "unknown",
      runNumber: env.CIRCLE_BUILD_NUM
    });
  }

  if (env.TF_BUILD === "True" || env.TF_BUILD === "true") {
    return build("azure-pipelines", {
      repositoryUrl: env.BUILD_REPOSITORY_URI,
      workflow: env.BUILD_DEFINITIONNAME,
      job: env.SYSTEM_JOBDISPLAYNAME,
      runUrl: env.BUILD_BUILDURI,
      actor: env.BUILD_REQUESTEDFOR,
      environment,
      runner,
      trigger: env.BUILD_REASON,
      runNumber: env.BUILD_BUILDNUMBER
    });
  }

  if (env.BUILDKITE === "true") {
    return build("buildkite", {
      repositoryUrl: env.BUILDKITE_REPO,
      workflow: env.BUILDKITE_PIPELINE_NAME,
      job: env.BUILDKITE_LABEL,
      runUrl: env.BUILDKITE_BUILD_URL,
      actor: env.BUILDKITE_BUILD_CREATOR,
      environment,
      runner,
      trigger: env.BUILDKITE_PULL_REQUEST && env.BUILDKITE_PULL_REQUEST !== "false" ? "pull_request" : "unknown",
      runNumber: env.BUILDKITE_BUILD_NUMBER
    });
  }

  return build("local", { environment, runner });
}

export const PROVENANCE_PROVIDERS = PROVIDERS;
export const PROVENANCE_TRIGGERS = TRIGGERS;
