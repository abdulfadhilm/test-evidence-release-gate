const SUPPORTED_LINES = Object.freeze({
  22: Object.freeze({ minimum: [22, 13, 0], securityFloor: [22, 24, 0] }),
  24: Object.freeze({ minimum: [24, 0, 0], securityFloor: [24, 24, 0] }),
  26: Object.freeze({ minimum: [26, 0, 0], securityFloor: [26, 15, 1] })
});

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

export function assessNodeRuntime(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    return {
      supported: false,
      securityCurrent: false,
      status: 'invalid-version',
      message: 'Node.js version must be a stable semantic version.'
    };
  }

  const parsed = version.split('.').map(Number);
  const line = SUPPORTED_LINES[parsed[0]];

  if (!line) {
    return {
      supported: false,
      securityCurrent: false,
      status: 'unsupported-major',
      message: 'Supported Node.js release lines are 22, 24 and 26.'
    };
  }

  if (compareVersions(parsed, line.minimum) < 0) {
    return {
      supported: false,
      securityCurrent: false,
      status: 'below-minimum',
      message: `Node.js ${parsed[0]}.${line.minimum[1]}.${line.minimum[2]} or newer is required on this release line.`
    };
  }

  if (compareVersions(parsed, line.securityFloor) < 0) {
    const floor = line.securityFloor.join('.');
    return {
      supported: true,
      securityCurrent: false,
      status: 'security-update-required',
      message: `Update Node.js ${parsed[0]}.x to ${floor} or later to meet the supported security patch baseline.`
    };
  }

  return {
    supported: true,
    securityCurrent: true,
    status: 'supported-current',
    message: 'Supported Node.js LTS line and reviewed security patch baseline.'
  };
}
