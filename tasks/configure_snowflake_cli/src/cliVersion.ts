// Copyright 2024 Snowflake Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// First Snowflake CLI release that has a Snowflake-managed build.
export const MANAGED_MIN_MAJOR = 3;
export const MANAGED_MIN_MINOR = 29;

// Accepted `cliVersion` values: empty, an exact version (3.34.0, 3.34.0rc1),
// or a PyPI wildcard (3.16.*). Anything else is rejected before it reaches an
// installer.
//
// The suffix is an optional leading identifier followed by strictly delimited
// segments, so every character can only be matched one way. A nested optional
// delimiter (`([.-]?[A-Za-z0-9]+)*`) backtracks exponentially on malformed
// input.
const CLI_VERSION_PATTERN = /^([0-9]+(\.[0-9]+)*\.\*|[0-9]+(\.[0-9]+)+([A-Za-z][A-Za-z0-9]*)?([.-][A-Za-z0-9]+)*)?$/;

// Exact versions that the Snowflake-managed installer can pin.
const MANAGED_VERSION_PATTERN = /^([0-9]+)\.([0-9]+)\.([0-9]+)(-[A-Za-z0-9]+)?$/;

// Parses the content of the repository's stable_version.txt. Only an exact
// version is accepted (no wildcards), and surrounding whitespace is trimmed
// without collapsing whitespace inside the value.
export function parseStableVersion(raw: string, url: string): string {
    const stable = raw.trim();
    if (!MANAGED_VERSION_PATTERN.test(stable)) {
        throw new Error(`${url} did not return a valid Snowflake CLI version: '${stable.slice(0, 80)}'.`);
    }
    return stable;
}

// Pinned installs always keep auto-upgrade off. Unpinned installs default to
// off and respect an explicit override. An empty or whitespace-only override
// counts as unset: the CLI would then fall back to config.toml, which could
// leave auto-upgrade enabled.
export function resolveAutoUpgrade(requestedVersion: string, override: string | undefined): string {
    if (requestedVersion !== '') {
        return 'false';
    }
    return override?.trim() || 'false';
}

export type InstallSource = 'managed' | 'pypi';

// Returns the requested version, or '' when the current stable release is
// wanted (input left empty or set to `latest`).
export function normalizeRequestedVersion(cliVersion: string | undefined): string {
    const trimmed = (cliVersion ?? '').trim();
    return trimmed.toLowerCase() === 'latest' ? '' : trimmed;
}

export function validateRequestedVersion(requested: string): void {
    if (!CLI_VERSION_PATTERN.test(requested)) {
        throw new Error(
            `Invalid cliVersion '${requested}'. Use an exact version such as 3.34.0, ` +
            `a PyPI wildcard such as 3.16.*, or 'latest'.`
        );
    }
}

// An empty version (current stable) and exact versions from 3.29.0 use the
// Snowflake-managed build. Earlier versions and PyPI specifiers such as 3.16
// or 3.16.* install from PyPI, so existing pins keep working.
export function selectInstallSource(requested: string): InstallSource {
    if (requested === '') {
        return 'managed';
    }
    const match = MANAGED_VERSION_PATTERN.exec(requested);
    if (match === null) {
        return 'pypi';
    }
    const major = parseInt(match[1], 10);
    const minor = parseInt(match[2], 10);
    if (major > MANAGED_MIN_MAJOR || (major === MANAGED_MIN_MAJOR && minor >= MANAGED_MIN_MINOR)) {
        return 'managed';
    }
    return 'pypi';
}
