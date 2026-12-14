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
const CLI_VERSION_PATTERN = /^([0-9]+(\.[0-9]+)*\.\*|[0-9]+(\.[0-9]+)+([.-]?[A-Za-z0-9]+)*)?$/;

// Exact versions that the Snowflake-managed installer can pin.
const MANAGED_VERSION_PATTERN = /^([0-9]+)\.([0-9]+)\.([0-9]+)(-[A-Za-z0-9]+)?$/;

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
