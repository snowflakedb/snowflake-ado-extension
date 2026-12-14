// Copyright 2024 Snowflake Inc.

import tmrm = require('azure-pipelines-task-lib/mock-run');
import path from 'path';
import fs from 'fs';
import {TEMP_CONFIG_FILE_PATH, MANAGED_HOME_DIR, MANAGED_TEST_HOME} from './constants'

const taskPath = path.join(__dirname, '..', '..', 'main.js');

// Simulates a persistent agent that already has the requested Snowflake-managed
// CLI installed, so the managed path runs without network access or install.sh.
const requested = process.env['TEST_REQUESTED_VERSION'] ?? '3.29.0';
const recorded = process.env['TEST_RECORDED_VERSION'] ?? requested;

const versionDir = path.join(MANAGED_HOME_DIR, requested);
fs.mkdirSync(versionDir, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'testFiles', 'snow'), path.join(versionDir, 'snow'));
fs.chmodSync(path.join(versionDir, 'snow'), 0o755);
fs.mkdirSync(path.join(MANAGED_HOME_DIR, 'bin'), { recursive: true });
fs.symlinkSync(path.join(versionDir, 'snow'), path.join(MANAGED_HOME_DIR, 'bin', 'snow'));
fs.writeFileSync(path.join(MANAGED_HOME_DIR, '.current'), recorded + '\n');

delete process.env["UV_TOOL_BIN_DIR"];
process.env["HOME"] = MANAGED_TEST_HOME;
process.env["CONFIG_TOML_FILE_OUTPUT_PATH"] = TEMP_CONFIG_FILE_PATH;
if (process.env['TEST_AUTO_UPGRADE_OVERRIDE'] !== undefined) {
    process.env["SNOWFLAKE_CLI_AUTO_UPGRADE"] = process.env['TEST_AUTO_UPGRADE_OVERRIDE'];
}

const task: tmrm.TaskMockRunner = new tmrm.TaskMockRunner(taskPath);
task.setInput('configFilePath', path.join(__dirname, 'testFiles', 'config.toml'));
task.setInput('cliVersion', requested);
task.run(true);
