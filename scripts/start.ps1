$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    throw "Node.js is not installed. Install a supported Node.js release."
}

$runtimeCheck = "import { assessNodeRuntime } from './packages/core/runtime-support.mjs'; const result = assessNodeRuntime(process.versions.node); console.log((result.supported ? 'PASS ' : 'FAIL ') + result.message); if (!result.supported) process.exit(1); if (!result.securityCurrent) console.error('WARN: ' + result.message);"
& $node.Source --input-type=module -e $runtimeCheck
if ($LASTEXITCODE -ne 0) {
    throw "The installed Node.js runtime is not supported."
}

if (-not $env:TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY -or $env:TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY.Length -lt 24) {
    $secure = Read-Host "Enter an administrator secret (at least 24 characters)" -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)

    try {
        $env:TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

$key = $env:TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY

if ($key.Length -lt 24 -or $key.Length -gt 256) {
    throw "Administrator key must contain 24 to 256 printable ASCII characters."
}

foreach ($character in $key.ToCharArray()) {
    $code = [int]$character
    if ($code -lt 33 -or $code -gt 126) {
        throw "Administrator key must contain printable ASCII characters without whitespace."
    }
}

$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) {
    throw "npm.cmd was not found. Install Node.js with npm and ensure it is on PATH."
}

& $npm.Source run api

if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
