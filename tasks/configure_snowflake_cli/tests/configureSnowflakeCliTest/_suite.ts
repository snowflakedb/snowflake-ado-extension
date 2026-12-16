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

import * as path from 'path';
import * as assert from 'assert';
import fs from 'fs';
import * as ttm from 'azure-pipelines-task-lib/mock-test';
import {TEMP_CONFIG_FILE_PATH, TEMP_EXEC_OUTPUT_PATH, MANAGED_HOME_DIR} from './constants'
import {installerEnv, uvChildEnv, findMissingTools} from '../../src/installSnowflakeCli';
import {normalizeRequestedVersion, parseStableVersion, resolveAutoUpgrade, selectInstallSource, validateRequestedVersion} from '../../src/cliVersion';


describe('Snowflake Cli configuration', function () {

    afterEach(() => {
        if (fs.existsSync(path.join(__dirname, 'temp'))){
            fs.rmSync(path.join(__dirname, 'temp'), { recursive: true, force: true });
        }
    });

    it('it should configure files', function(done: Mocha.Done) {
        this.timeout(10000);    
        const tp: string = path.join(__dirname, 'successSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);
    
        tr.runAsync().then(async () => {
            const test = require ('node:test');

            console.log(tr.succeeded);
            assert.equal(tr.succeeded, true, 'should have succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 0, "should have no errors");
            
            const snowflakeConfigPath =  path.join(TEMP_CONFIG_FILE_PATH, "config.toml");
            const newExecutablePath =  path.join(TEMP_EXEC_OUTPUT_PATH, 'snow');

            await test('Should display prepend command', () => {
                assert.equal(tr.stdout.indexOf(`##vso[task.prependpath]${TEMP_EXEC_OUTPUT_PATH}`) >= 0, true, "should display prepend command");
            })

            const content: string = fs.readFileSync(snowflakeConfigPath,'utf8');

            await test('Output config.toml file should contain demo_user', () => {
                assert.equal(content.indexOf('user = "demo_user"') >= 0, true, 'should contain demo_user');
            })

            await test('File should be installed in output path', () => {
                assert.equal(fs.existsSync(newExecutablePath), true, 'File should be installed');
            })

            done();
        }).catch((error) => {
            done(error);
        });
    });    

    it('it should fail configuring config.toml file', function(done: Mocha.Done) {  
        this.timeout(10000);      
        const tp: string = path.join(__dirname, 'configFileNotFoundSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);
    
        tr.runAsync().then(async () => {
            const test = require ('node:test');
            assert.equal(tr.succeeded, false, 'should have not succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 1, "should one error");
            assert.match(tr.errorIssues[0], new RegExp('no such file or directory'), 'file should not exists');

            done();
        }).catch((error) => {
            done(error);
        });
    });

    it('it should succeed with workload identity when connectedServiceName is provided', function(done: Mocha.Done) {
        this.timeout(10000);
        const tp: string = path.join(__dirname, 'workloadIdentitySuccessWithTokenSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);

        tr.runAsync().then(async () => {
            const test = require ('node:test');

            assert.equal(tr.succeeded, true, 'should have succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 0, "should have no errors");

            await test('Should set SNOWFLAKE_AUTHENTICATOR to WORKLOAD_IDENTITY', () => {
                assert.equal(tr.stdout.indexOf('SNOWFLAKE_AUTHENTICATOR=WORKLOAD_IDENTITY') >= 0, true, "should set SNOWFLAKE_AUTHENTICATOR");
            })

            await test('Should set SNOWFLAKE_WORKLOAD_IDENTITY_PROVIDER to OIDC', () => {
                assert.equal(tr.stdout.indexOf('SNOWFLAKE_WORKLOAD_IDENTITY_PROVIDER=OIDC') >= 0, true, "should set SNOWFLAKE_WORKLOAD_IDENTITY_PROVIDER");
            })

            await test('Should set SF_CICD_AUTH_TYPE to oidc', () => {
                assert.equal(tr.stdout.indexOf('SF_CICD_AUTH_TYPE=oidc') >= 0, true, "should set SF_CICD_AUTH_TYPE");
            })

            await test('Should set SNOWFLAKE_TOKEN as secret', () => {
                assert.equal(tr.stdout.indexOf('SNOWFLAKE_TOKEN=') >= 0, true, "should set SNOWFLAKE_TOKEN");
            })

            await test('Should log success message', () => {
                assert.equal(tr.stdout.indexOf('Workload identity authentication configured successfully') >= 0, true, "should log success");
            })

            done();
        }).catch((error) => {
            done(error);
        });
    });

    it('it should fail when useWorkloadIdentity is true but connectedServiceName is missing', function(done: Mocha.Done) {
        this.timeout(10000);    
        const tp: string = path.join(__dirname, 'workloadIdentitySuccessSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);
    
        tr.runAsync().then(async () => {
            const test = require ('node:test');
            assert.equal(tr.succeeded, false, 'should have not succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 1, "should have one error");
            assert.match(tr.errorIssues[0], new RegExp('connectedServiceName is required'), 'should report missing connectedServiceName');

            done();
        }).catch((error) => {
            done(error);
        });
    });

    it('it should fail when a required pipeline variable is missing', function(done: Mocha.Done) {
        this.timeout(10000);
        const tp: string = path.join(__dirname, 'workloadIdentityMissingVariableSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);

        tr.runAsync().then(async () => {
            const test = require ('node:test');
            assert.equal(tr.succeeded, false, 'should have not succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 1, "should have one error");
            assert.match(tr.errorIssues[0], new RegExp("Missing required pipeline variable 'System.AccessToken'"), 'should report missing System.AccessToken');

            done();
        }).catch((error) => {
            done(error);
        });
    });

    it('it should use ~/.local/bin when UV_TOOL_BIN_DIR is not set', function(done: Mocha.Done) {
        this.timeout(10000);
        const tp: string = path.join(__dirname, 'UvToolBinDirNotSetSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);

        tr.runAsync().then(async () => {
            assert.equal(tr.succeeded, true, 'should have succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 0, "should have no errors");
            assert.equal(fs.existsSync(path.join(TEMP_EXEC_OUTPUT_PATH, 'snow')), true, 'File should be installed');

            done();
        }).catch((error) => {
            done(error);
        });
    });
    it('it should use the Snowflake-managed install for a pin from 3.29.0 and keep auto-upgrade off', function(done: Mocha.Done) {
        this.timeout(10000);
        const tp: string = path.join(__dirname, 'managedInstalledSample.js');
        process.env['TEST_REQUESTED_VERSION'] = '3.29.0';
        process.env['TEST_AUTO_UPGRADE_OVERRIDE'] = 'true';
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);

        tr.runAsync().then(() => {
            assert.equal(tr.succeeded, true, 'should have succeeded');
            assert.equal(tr.warningIssues.length, 0, "should have no warnings");
            assert.equal(tr.errorIssues.length, 0, "should have no errors");
            assert.equal(tr.stdout.indexOf('3.29.0 is already installed') >= 0, true, 'should reuse the existing install');
            assert.equal(tr.stdout.indexOf(`##vso[task.prependpath]${path.join(MANAGED_HOME_DIR, 'bin')}`) >= 0, true, 'should prepend the managed bin directory');
            assert.match(tr.stdout, /variable=SNOWFLAKE_CLI_AUTO_UPGRADE;[^\]]*\]false/, 'pinned installs always disable auto-upgrade');
            done();
        }).catch((error) => {
            done(error);
        }).finally(() => {
            delete process.env['TEST_REQUESTED_VERSION'];
            delete process.env['TEST_AUTO_UPGRADE_OVERRIDE'];
        });
    });

    it('it should fail when the installed managed version differs from the requested one', function(done: Mocha.Done) {
        this.timeout(10000);
        const tp: string = path.join(__dirname, 'managedInstalledSample.js');
        process.env['TEST_REQUESTED_VERSION'] = '3.29.0';
        process.env['TEST_RECORDED_VERSION'] = '3.34.0';
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);

        tr.runAsync().then(() => {
            assert.equal(tr.succeeded, false, 'should have not succeeded');
            assert.equal(tr.errorIssues.length, 1, "should have one error");
            assert.match(tr.errorIssues[0], /Expected Snowflake CLI 3\.29\.0 but the installer installed '3\.34\.0'/);
            done();
        }).catch((error) => {
            done(error);
        }).finally(() => {
            delete process.env['TEST_REQUESTED_VERSION'];
            delete process.env['TEST_RECORDED_VERSION'];
        });
    });

    it('it should reject a cliVersion that is not a version', function(done: Mocha.Done) {
        this.timeout(10000);
        const tp: string = path.join(__dirname, 'invalidVersionSample.js');
        const tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);

        tr.runAsync().then(() => {
            assert.equal(tr.succeeded, false, 'should have not succeeded');
            assert.equal(tr.errorIssues.length, 1, "should have one error");
            assert.match(tr.errorIssues[0], /Invalid cliVersion/);
            done();
        }).catch((error) => {
            done(error);
        });
    });

    describe('CLI version selection', function () {
        it('treats an empty version and latest as the current stable release', function () {
            assert.equal(normalizeRequestedVersion(undefined), '');
            assert.equal(normalizeRequestedVersion(''), '');
            assert.equal(normalizeRequestedVersion(' latest '), '');
            assert.equal(selectInstallSource(''), 'managed');
        });

        it('uses the managed build from 3.29.0', function () {
            for (const version of ['3.29.0', '3.34.0', '3.100.1', '4.0.0', '3.30.0-rc1']) {
                assert.equal(selectInstallSource(version), 'managed', version);
            }
        });

        it('uses PyPI before 3.29.0 and for PyPI specifiers', function () {
            for (const version of ['3.28.0', '3.15.0', '2.1.0', '3.16', '3.16.*', '3.29', '3.29.0rc1', '3.29.*']) {
                assert.equal(selectInstallSource(version), 'pypi', version);
            }
        });

        it('rejects values that are not versions', function () {
            for (const version of ['3.16.0; echo', '$(id)', 'v3.16.0', '3..0', '3.16.0 ', '--index-url=x']) {
                assert.throws(() => validateRequestedVersion(version), /Invalid cliVersion/, version);
            }
            for (const version of ['', '3.16', '3.16.*', '3.34.0', '3.34.0rc1', '3.34.0-rc1']) {
                assert.doesNotThrow(() => validateRequestedVersion(version), version);
            }
        });

        it('accepts the version forms PyPI and the managed build publish', function () {
            for (const version of ['3.34.0', '3.34.0rc1', '3.34.0-rc1', '3.34.0-rc.1', '3.34.0.post1', '3.34.0a1.dev2', '3.34.0.1']) {
                assert.doesNotThrow(() => validateRequestedVersion(version), version);
            }
        });

        it('rejects malformed input in linear time', function () {
            // The previous pattern backtracked exponentially: 26 letters took ~2.5s.
            const started = Date.now();
            for (const letters of [26, 40, 5000]) {
                assert.throws(() => validateRequestedVersion('3.34.0' + 'a'.repeat(letters) + '!'), /Invalid cliVersion/);
            }
            assert.ok(Date.now() - started < 500, `validation took ${Date.now() - started}ms`);
        });
    });

    describe('Stable version resolution', function () {
        const url = 'https://example.invalid/stable_version.txt';

        it('trims surrounding whitespace', function () {
            assert.equal(parseStableVersion('3.35.0\n', url), '3.35.0');
            assert.equal(parseStableVersion('  3.35.0\r\n', url), '3.35.0');
        });

        it('rejects values that are not an exact version and names the source', function () {
            for (const raw of ['', '\n', '3.35.0\nfoo', '3.35.*', '3.35', 'latest', '<html>Not Found</html>', '3.35.0 3.36.0']) {
                assert.throws(() => parseStableVersion(raw, url), new RegExp(`${url} did not return a valid Snowflake CLI version`), JSON.stringify(raw));
            }
        });
    });

    describe('Auto-upgrade setting', function () {
        it('always disables auto-upgrade for pinned installs', function () {
            for (const override of [undefined, '', 'true', ' true ']) {
                assert.equal(resolveAutoUpgrade('3.29.0', override), 'false');
            }
        });

        it('defaults to off for unpinned installs and treats empty as unset', function () {
            for (const override of [undefined, '', '   ']) {
                assert.equal(resolveAutoUpgrade('', override), 'false');
            }
        });

        it('respects an explicit override for unpinned installs', function () {
            assert.equal(resolveAutoUpgrade('', 'true'), 'true');
            assert.equal(resolveAutoUpgrade('', ' true '), 'true');
        });
    });
    describe('Install environment hardening', function () {
        const overrides: { [key: string]: string } = {
            SNOWFLAKE_CLI_MANAGED_REPO: 'https://invalid.example',
            SNOWFLAKE_CLI_MANAGED_MANIFEST_PUBKEY_FILE: '/nonexistent/pubkey.pem',
            SNOWFLAKE_CLI_VERSION: '3.34.0',
            SNOWFLAKE_CLI_MANAGED_HOME: '/nonexistent/managed-home',
            CURL_HOME: '/nonexistent/curl',
            UV_DEFAULT_INDEX: 'https://invalid.example/simple',
            UV_INDEX_URL: 'https://invalid.example/simple',
            UV_EXTRA_INDEX_URL: 'https://invalid.example/simple',
            UV_INSECURE_HOST: 'pypi.org',
            PIP_INDEX_URL: 'https://invalid.example/simple',
            KEEP_ME: 'kept',
        };

        beforeEach(function () {
            Object.assign(process.env, overrides);
        });

        afterEach(function () {
            for (const key of Object.keys(overrides)) {
                delete process.env[key];
            }
        });

        it('strips installer override variables and pins the managed home', function () {
            const env = installerEnv('/agent/snowflake-cli');
            for (const key of ['SNOWFLAKE_CLI_MANAGED_REPO', 'SNOWFLAKE_CLI_MANAGED_MANIFEST_PUBKEY_FILE', 'SNOWFLAKE_CLI_VERSION', 'CURL_HOME']) {
                assert.equal(env[key], undefined, key);
            }
            assert.equal(env['SNOWFLAKE_CLI_MANAGED_HOME'], '/agent/snowflake-cli');
            assert.equal(env['NON_INTERACTIVE'], '1');
            assert.equal(env['SKIP_PATH_PROMPT'], '1');
            assert.equal(env['KEEP_ME'], 'kept');
        });

        it('strips uv and pip settings from the PyPI install', function () {
            const env = uvChildEnv('/agent/bin');
            for (const key of ['UV_DEFAULT_INDEX', 'UV_INDEX_URL', 'UV_EXTRA_INDEX_URL', 'UV_INSECURE_HOST', 'PIP_INDEX_URL']) {
                assert.equal(env[key], undefined, key);
            }
            assert.equal(env['UV_TOOL_BIN_DIR'], '/agent/bin');
            assert.equal(env['KEEP_ME'], 'kept');
        });
    });

    describe('Installer prerequisites', function () {
        it('reports the tools missing from the agent', function () {
            const present = new Set(['curl', 'tar']);
            const which = (tool: string) => present.has(tool) ? `/usr/bin/${tool}` : undefined;
            assert.deepEqual(findMissingTools(['curl', 'openssl', 'tar'], which), ['openssl']);
            assert.deepEqual(findMissingTools(['curl', 'tar'], which), []);
        });
    });
});