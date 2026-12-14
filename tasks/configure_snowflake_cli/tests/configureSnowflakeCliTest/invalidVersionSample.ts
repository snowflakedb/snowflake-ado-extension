// Copyright 2024 Snowflake Inc.

import tmrm = require('azure-pipelines-task-lib/mock-run');
import path from 'path';
import {TEMP_CONFIG_FILE_PATH, TEMP_EXEC_OUTPUT_PATH} from './constants'

const taskPath = path.join(__dirname, '..', '..', 'main.js');

const task: tmrm.TaskMockRunner = new tmrm.TaskMockRunner(taskPath);
process.env["CONFIG_TOML_FILE_OUTPUT_PATH"] = TEMP_CONFIG_FILE_PATH;
process.env["SNOW_EXECUTABLE_OUTPUT_PATH"] = TEMP_EXEC_OUTPUT_PATH;

task.setInput('configFilePath', path.join(__dirname, 'testFiles', 'config.toml'));
task.setInput('cliVersion', '3.16.0; echo pwned');
task.run(true);
