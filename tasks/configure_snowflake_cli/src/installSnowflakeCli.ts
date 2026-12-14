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

﻿import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import tl = require('azure-pipelines-task-lib');
import * as utils from './taskutil';
import * as versions from './cliVersion';

const MANAGED_REPO = 'https://sfc-repo.snowflakecomputing.com/snowflake-cli';
const PYPI_INDEX = 'https://pypi.org/simple';

// Environment variables that can redirect the Snowflake-managed installer
// (repository, manifest signing key, version, install location, curl config).
// They are removed from the installer's environment so that variables defined
// on the pipeline cannot change what gets installed.
const MANAGED_INSTALLER_OVERRIDES = [
    'SNOWFLAKE_CLI_MANAGED_REPO',
    'SNOWFLAKE_CLI_MANAGED_MANIFEST_PUBKEY_FILE',
    'SNOWFLAKE_CLI_VERSION',
    'SNOWFLAKE_CLI_MANAGED_HOME',
    'CURL_HOME',
];

function uvDownloadUrl(): string {
    return `https://github.com/astral-sh/uv/releases/download/${utils.UV_VERSION}/uv-x86_64-unknown-linux-gnu.tar.gz`;
}

function assertSupportedPlatform() {
    if (utils.getPlatform() !== utils.Platform.Linux) {
        throw new Error(
            `The Snowflake CLI Azure DevOps extension currently supports Linux agents only. ` +
            `Detected platform: ${utils.Platform[utils.getPlatform()]}.`
        );
    }
}

function sha256File(filePath: string): string {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex');
}

// Downloads the pinned uv release tarball, verifies it against the pinned
// SHA-256, extracts it, and returns the absolute path to the `uv` binary.
function installUv(): string {
    assertSupportedPlatform();

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snowflake-cli-uv-'));
    const archivePath = path.join(workDir, 'uv.tar.gz');
    const url = uvDownloadUrl();

    const downloadResult = tl.execSync('curl', [
        '--fail', '--silent', '--show-error', '--location',
        '--output', archivePath,
        url,
    ]);
    if (downloadResult.code !== 0) {
        throw new Error(`Failed to download uv ${utils.UV_VERSION} from ${url}: ${downloadResult.stderr}`);
    }

    const actualSha = sha256File(archivePath);
    if (actualSha.toLowerCase() !== utils.UV_LINUX_X86_64_SHA256.toLowerCase()) {
        throw new Error(
            `uv tarball checksum mismatch. Expected SHA-256 ${utils.UV_LINUX_X86_64_SHA256}, ` +
            `got ${actualSha}. Refusing to install an unverified binary.`
        );
    }

    const extractResult = tl.execSync('tar', ['-xzf', archivePath, '-C', workDir]);
    if (extractResult.code !== 0) {
        throw new Error(`Failed to extract uv tarball: ${extractResult.stderr}`);
    }

    const uvBinary = path.join(workDir, 'uv-x86_64-unknown-linux-gnu', 'uv');
    if (!fs.existsSync(uvBinary)) {
        throw new Error(`Extracted uv binary not found at expected path: ${uvBinary}`);
    }
    fs.chmodSync(uvBinary, 0o755);
    return uvBinary;
}

// uv installs tool executables into $UV_TOOL_BIN_DIR, otherwise $XDG_BIN_HOME,
// otherwise ~/.local/bin. It does not publish that path back to the pipeline,
// so an unset UV_TOOL_BIN_DIR must resolve to the same directory uv uses.
function resolveUvToolBinDir(): string {
    const configured = tl.getVariable(utils.UV_TOOL_BIN_DIR);
    if (configured) {
        return configured;
    }
    if (process.env.XDG_BIN_HOME) {
        return process.env.XDG_BIN_HOME;
    }
    const home = process.env.HOME || os.homedir();
    return path.join(home, '.local', 'bin');
}

// Copy of the process environment without uv/pip settings, so package-index
// and config overrides defined on the pipeline cannot redirect resolution of
// the snowflake-cli package. UV_TOOL_BIN_DIR is set explicitly afterwards.
export function uvChildEnv(uvToolBinDir: string): { [key: string]: string } {
    const env: { [key: string]: string } = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !/^(UV|PIP)_/.test(key)) {
            env[key] = value;
        }
    }
    env[utils.UV_TOOL_BIN_DIR] = uvToolBinDir;
    return env;
}

// Copies the snow executable installed by `uv tool install` into a stable,
// exported directory so the rest of the pipeline can resolve `snow` on PATH.
function addExecutableToPathVariable(uvToolBinDir: string) {
    const snowExecutableName = utils.getPlatform() == utils.Platform.Windows ? "snow.exe" : "snow";
    const installedSnowPath = path.join(uvToolBinDir, snowExecutableName);
    const outputDir = tl.getVariable(utils.SNOW_EXECUTABLE_OUTPUT_PATH)
        ?? path.join(uvToolBinDir, 'snow_uv_path');
    utils.createDirectory(outputDir);
    const newSnowPath = path.join(outputDir, snowExecutableName);
    fs.copyFileSync(installedSnowPath, newSnowPath);

    tl.prependPath(outputDir);
}

// PyPI fallback for versions without a Snowflake-managed build. Installs
// exactly the requested version from pypi.org, ignoring uv/pip index and
// config overrides.
function installSnowflakeCliWithUv(requestedVersion: string, uvToolBinDir: string) {
    const uvBinary = installUv();
    const spec = `${utils.SNOWFLAKE_PACKAGE_NAME}==${requestedVersion}`;

    console.log(`Installing Snowflake CLI ${requestedVersion} from PyPI...`);
    const result = tl.execSync(uvBinary, [
        'tool', 'install', '--force', '--no-cache', '--no-config',
        '--default-index', PYPI_INDEX, spec,
    ], {
        env: uvChildEnv(uvToolBinDir),
    });
    if (result.code !== 0) {
        throw new Error("Error while installing snowflake-cli: " + result.stderr);
    }
}

function managedHome(): string {
    const home = process.env.HOME || os.homedir();
    return path.join(home, '.local', 'share', 'snowflake-cli');
}

// `-q` must be the first curl argument for it to skip any curlrc file.
function curlArgs(...args: string[]): string[] {
    return ['-q', '--fail', '--silent', '--show-error', '--location', ...args];
}

function resolveStableVersion(): string {
    const url = `${MANAGED_REPO}/stable_version.txt`;
    const result = tl.execSync('curl', curlArgs(url));
    if (result.code !== 0) {
        throw new Error(`Failed to resolve the current stable Snowflake CLI version from ${url}: ${result.stderr}`);
    }
    const stable = result.stdout.replace(/\s+/g, '');
    versions.validateRequestedVersion(stable);
    if (stable === '') {
        throw new Error(`${url} did not return a version.`);
    }
    return stable;
}

export function installerEnv(home: string): { [key: string]: string } {
    const env: { [key: string]: string } = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !MANAGED_INSTALLER_OVERRIDES.includes(key)) {
            env[key] = value;
        }
    }
    env['SNOWFLAKE_CLI_MANAGED_HOME'] = home;
    env['NON_INTERACTIVE'] = '1';
    env['SKIP_PATH_PROMPT'] = '1';
    return env;
}

// Tools the Snowflake-managed installer shells out to. Self-hosted agents may
// not have them, and the task cannot install packages, so fail up front with a
// clear message instead of a cryptic installer error.
const MANAGED_INSTALLER_TOOLS = ['curl', 'openssl', 'tar'];

export function findMissingTools(tools: string[], which: (tool: string) => string | undefined): string[] {
    return tools.filter(tool => !which(tool));
}

function assertInstallerToolsAvailable() {
    const missing = findMissingTools(MANAGED_INSTALLER_TOOLS, tool => tl.which(tool, false));
    if (missing.length > 0) {
        throw new Error(
            `The Snowflake-managed installer requires ${missing.join(', ')} on the agent. ` +
            `Install ${missing.length === 1 ? 'it' : 'them'} on the agent image and re-run the pipeline.`
        );
    }
}

// install.sh refuses to reinstall the version bin/snow already points to,
// which happens on persistent agents.
function isManagedVersionInstalled(home: string, version: string): boolean {
    const versionedSnow = path.join(home, version, 'snow');
    try {
        if (fs.readlinkSync(path.join(home, 'bin', 'snow')) !== versionedSnow) {
            return false;
        }
        fs.accessSync(versionedSnow, fs.constants.X_OK);
        return true;
    }
    catch {
        return false;
    }
}

function readInstalledManagedVersion(home: string): string {
    try {
        return fs.readFileSync(path.join(home, '.current'), 'utf8').replace(/\s+/g, '');
    }
    catch {
        return '';
    }
}

// Installs the Snowflake-managed CLI with Snowflake's install.sh, which
// verifies the signed release manifest and the package checksum, then puts
// its bin directory on PATH. Needs neither Python nor uv.
function installManagedSnowflakeCli(requestedVersion: string) {
    assertSupportedPlatform();

    const home = managedHome();
    // A pinned version that is already installed needs no download tools.
    if (requestedVersion === '' || !isManagedVersionInstalled(home, requestedVersion)) {
        assertInstallerToolsAvailable();
    }
    const version = requestedVersion !== '' ? requestedVersion : resolveStableVersion();

    if (isManagedVersionInstalled(home, version)) {
        console.log(`Snowflake CLI ${version} is already installed in ${path.join(home, version)}.`);
    }
    else {
        console.log(`Installing Snowflake CLI ${version} with the Snowflake-managed installer...`);
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snowflake-cli-install-'));
        try {
            const installer = path.join(workDir, 'install-snowflake-cli.sh');
            const download = tl.execSync('curl', curlArgs('--output', installer, `${MANAGED_REPO}/install.sh`));
            if (download.code !== 0) {
                throw new Error(`Failed to download the Snowflake CLI installer: ${download.stderr}`);
            }
            const result = tl.execSync('sh', [installer, '--version', version, '--no-auto-upgrade'], {
                env: installerEnv(home),
            });
            if (result.code !== 0) {
                throw new Error(`Error while installing snowflake-cli ${version}: ${result.stderr}`);
            }
        }
        finally {
            fs.rmSync(workDir, { recursive: true, force: true });
        }
    }

    // Installers published before Snowflake CLI 3.34.0 ignore --version and
    // install the current stable release. Fail rather than run a version
    // nobody asked for.
    const installed = readInstalledManagedVersion(home);
    if (installed !== version) {
        throw new Error(`Expected Snowflake CLI ${version} but the installer installed '${installed}'.`);
    }

    // A config.toml deployed later can replace the one install.sh wrote with
    // --no-auto-upgrade; the environment variable overrides config either way.
    // Pinned installs always keep auto-upgrade off. Unpinned installs default
    // to off and respect an explicit override.
    const autoUpgrade = requestedVersion !== ''
        ? 'false'
        : (tl.getVariable(utils.SNOWFLAKE_CLI_AUTO_UPGRADE) ?? 'false');
    tl.setVariable(utils.SNOWFLAKE_CLI_AUTO_UPGRADE, autoUpgrade);
    process.env[utils.SNOWFLAKE_CLI_AUTO_UPGRADE] = autoUpgrade;

    tl.prependPath(path.join(home, 'bin'));
}

export async function installSnowflakeCli(cliVersion: string | undefined) {
    try {
        const requestedVersion = versions.normalizeRequestedVersion(cliVersion);
        versions.validateRequestedVersion(requestedVersion);

        if (versions.selectInstallSource(requestedVersion) === 'managed') {
            installManagedSnowflakeCli(requestedVersion);
            return;
        }

        const uvToolBinDir = resolveUvToolBinDir();
        const disableSnowInstallation = tl.getVariable(utils.DISABLE_SNOW_INSTALLATION_WITH_UV);
        if (disableSnowInstallation === undefined || disableSnowInstallation == 'false') {
            installSnowflakeCliWithUv(requestedVersion, uvToolBinDir);
        }

        addExecutableToPathVariable(uvToolBinDir);
    }
    catch (err: any) {
        tl.setResult(tl.TaskResult.Failed, err.message);
    }
}
