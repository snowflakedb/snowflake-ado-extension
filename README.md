# DevOps for Snowflake CLI

## Usage

This extension streamlines installing and using [Snowflake CLI](https://docs.snowflake.com/developer-guide/snowflake-cli-v2/index) in your Azure Pipelines. The CLI is installed with Snowflake's managed standalone installer, so it doesn't depend on (or conflict with) your project's Python dependencies. It automatically sets up the input config file within the `~/.snowflake/` directory.

The extension contributes a single build task, `ConfigureSnowflakeCLI@1`, that enables automation of your Snowflake CLI workflows, such as deploying Native Apps or running Snowpark scripts within your Snowflake environment.

## Inputs

### `cliVersion`

The Snowflake CLI version to install. For example, `3.34.0`. If not specified (or set to `latest`), the current stable Snowflake-managed release is installed.

Versions from `3.29.0` use the Snowflake-managed build. The task runs Snowflake's managed installer (`install.sh --version <cliVersion> --no-auto-upgrade`), which verifies the release manifest signature and the binary checksum, and puts `snow` on `PATH` from `~/.local/share/snowflake-cli/bin`. It requires neither Python nor uv, but the agent needs `curl`, `openssl` and `tar` (present on Microsoft-hosted Ubuntu agents); the task fails early with a clear message if one is missing. The task fails if the installed version differs from the requested one, and reuses an already-installed version on persistent agents.

CLI auto-upgrade is turned off for the job (`--no-auto-upgrade` and `SNOWFLAKE_CLI_AUTO_UPGRADE=false`), whether you pin `cliVersion` or take the current stable release, so the installed version is the one that runs for the whole job, even if your `config.toml` enables auto-upgrade. For an unpinned install you can set `SNOWFLAKE_CLI_AUTO_UPGRADE` yourself to override; pinned installs always keep auto-upgrade off.

For a `cliVersion` below `3.29.0`, or a PyPI specifier such as `3.16` or `3.16.*`, the task installs exactly that version from PyPI with uv, so existing pins keep working. uv/pip index and config overrides (`UV_*`, `PIP_*`) are ignored for this install, so the package is always resolved from `pypi.org`.

### `configFilePath`

Path to the configuration file (`config.toml`) in your repository. The path must be relative to the root of your repository.

### `useWorkloadIdentity`

Boolean flag to enable workload identity federation authentication. When set to `true`, the task will request an OIDC token from Azure DevOps using the specified service connection and configure the Snowflake driver to authenticate with the obtained token, eliminating the need for storing credentials as secrets. Requires `connectedServiceName` and Snowflake CLI `3.11.0` or later. Default is `false`.

### `connectedServiceName`

The name of an Azure Resource Manager service connection configured with workload identity federation. Required when `useWorkloadIdentity` is `true`. The task uses this service connection to request an OIDC token from Azure DevOps.

## How to Safely Configure the Pipeline

### Use workload identity authentication (OIDC)

Workload identity federation provides a secure way to authenticate with Snowflake from Azure DevOps pipelines without storing credentials as secrets. The task requests an OIDC token from Azure DevOps via the service connection and passes it to the Snowflake driver.

To set up workload identity authentication, follow these steps:

1. **Create an Azure App Registration with a federated credential**:

   Create an App Registration in Microsoft Entra ID and add a federated credential for your ADO service connection. See the [Azure documentation](https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-create-trust) for details.

2. **Create an Azure DevOps service connection**:

   In your ADO project, create an Azure Resource Manager service connection using Workload Identity Federation. Note the service connection name for the pipeline configuration.

3. **Configure Snowflake**:

   Create a service user with OIDC workload identity. Copy the **Issuer** and **Subject identifier** verbatim from the service connection's workload identity federation details in Azure DevOps. Their format depends on which issuer the service connection uses:

   | Issuer type | Issuer (`iss`) | Subject (`sub`) |
   |---|---|---|
   | Microsoft Entra (default for new service connections) | `https://login.microsoftonline.com/<Entra-Tenant-ID>/v2.0` | `<Entra-prefix>/sc/<ADO-Organization-ID>/<Service-Connection-ID>` |
   | Azure DevOps (deprecated; retires July 1, 2027) | `https://vstoken.dev.azure.com/<ADO-Organization-ID>` | `sc://<ADO-Org-Name>/<ADO-Project-Name>/<Service-Connection-Name>` |

   The audience (`aud`) is `api://AzureADTokenExchange` for both. Don't mix the columns: the Azure DevOps issuer takes the organization ID, not the Entra tenant ID. See Microsoft's [workload identity troubleshooting](https://learn.microsoft.com/azure/devops/pipelines/release/troubleshoot-workload-identity) for the formats.

   Use these values to create (or alter) the Snowflake user:

   ```sql
   CREATE USER <username>
     WORKLOAD_IDENTITY = (
       TYPE = OIDC
       ISSUER = 'https://login.microsoftonline.com/<Entra-Tenant-ID>/v2.0'
       SUBJECT = '<Subject identifier from the service connection>'
       OIDC_AUDIENCE_LIST = ('api://AzureADTokenExchange')
     )
     TYPE = SERVICE
     DEFAULT_ROLE = PUBLIC;
   ```

   For more details, see the [Snowflake documentation](https://docs.snowflake.com/en/user-guide/workload-identity-federation).

   > **Troubleshooting**: If authentication fails due to a claim mismatch, you can inspect the actual token claims by adding a debug step to your pipeline:
   >
   > ```yaml
   > - bash: |
   >     echo "$SNOWFLAKE_TOKEN" | cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null | python3 -m json.tool
   >   displayName: 'Debug: inspect OIDC token claims'
   >   env:
   >     SNOWFLAKE_TOKEN: $(SNOWFLAKE_TOKEN)
   > ```
   >
   > The task stores the OIDC token as a pipeline **secret**. Azure Pipelines does not inject secrets into later `script:` / `bash:` steps, so every later step that needs the token must map `env: SNOWFLAKE_TOKEN: $(SNOWFLAKE_TOKEN)`.

4. **Configure the pipeline**:

   Add a `config.toml` to your repository (no credentials needed):

   ```toml
   [connections.default]
   account = "<your_account>"
   warehouse = "COMPUTE_WH"
   role = "PUBLIC"
   ```

   Then configure your pipeline YAML:

   ```yaml
   trigger:
   - main

   pool:
     vmImage: ubuntu-latest

   steps:
   - task: ConfigureSnowflakeCLI@1
     inputs:
       configFilePath: './config.toml'
       cliVersion: 'latest'
       useWorkloadIdentity: true
       connectedServiceName: '<your-service-connection-name>'
     displayName: Configure Snowflake CLI with Workload Identity

   - script: |
       snow --version
       snow connection test
     env:
       SNOWFLAKE_TOKEN: $(SNOWFLAKE_TOKEN)
   ```

### Alternative authentication methods

The following methods can be used as alternatives to workload identity authentication:

#### Key-Pair Authentication

To set up Snowflake credentials for a specific connection, follow these steps:

1. **Add `config.toml` to Your Repository**:

   Create a `config.toml` file at the root of your repository with an empty connection configuration. For example:

   ```toml
   [connections]
   [connections.myconnection]
   user = ""
   database = ""
   ```

   This file serves as a template and should not include any sensitive credentials.

2. **Generate a Private Key**:

   Generate a key pair for your Snowflake account following this [user guide](https://docs.snowflake.com/en/user-guide/key-pair-auth).

3. **Store Credentials in Azure DevOps Pipeline Secrets**:

   Store each credential (e.g., account, private key, passphrase) in Azure DevOps Pipeline Secrets. Refer to the [Azure DevOps documentation](https://learn.microsoft.com/en-us/azure/devops/pipelines/process/set-secret-variables?view=azure-devops&tabs=yaml%2Cbash#secret-variable-in-the-ui) for detailed instructions on how to create and manage secrets.

4. **Configure the Snowflake CLI Task**:

   Add the `configFilePath` input to the Snowflake CLI task in your pipeline YAML file. This specifies the path to your `config.toml` file. For example:

   ```yaml
   - task: ConfigureSnowflakeCLI@1
     inputs:
       cliVersion: 'latest'
       configFilePath: 'config.toml'
   ```

5. **Define the Commands to Execute**

   Specify the Snowflake CLI commands you want to run. Below is an example that checks the installed version of the CLI and tests the connection:

   ```yaml
   - script: |
       snow --version
       snow connection test
     env:
      ...
   ```

6. **Map Secrets to Environment Variables in your script**:

   Use environment variables to map each secret. For example:

   ```yaml
   env:
     SNOWFLAKE_CONNECTIONS_MYCONNECTION_AUTHENTICATOR: 'SNOWFLAKE_JWT'
     SNOWFLAKE_CONNECTIONS_MYCONNECTION_PRIVATE_KEY_RAW: $(SNOWFLAKE_PRIVATE_KEY_RAW)
     SNOWFLAKE_CONNECTIONS_MYCONNECTION_ACCOUNT: $(SNOWFLAKE_ACCOUNT)
   ```

7. **[Optional] Set Up a Passphrase if Private Key is Encrypted**:

   Add an additional environment variable named `PRIVATE_KEY_PASSPHRASE` and set it to the private key passphrase. This passphrase will be used by Snowflake to decrypt the private key.

   ```yaml
     env:
       PRIVATE_KEY_PASSPHRASE: $(PASSPHRASE)  # Passphrase is only necessary if private key is encrypted.
   ```

8. **[Extra] Using Password Instead of Private Key**:

   Unset the environment variable `SNOWFLAKE_CONNECTIONS_MYCONNECTION_AUTHENTICATOR` and then add a new variable with the password as follows:

   ```yaml
   env:
     SNOWFLAKE_CONNECTIONS_MYCONNECTION_USER: $(SNOWFLAKE_USER)
     SNOWFLAKE_CONNECTIONS_MYCONNECTION_ACCOUNT: $(SNOWFLAKE_ACCOUNT)
     SNOWFLAKE_CONNECTIONS_MYCONNECTION_PASSWORD: $(SNOWFLAKE_PASSWORD)
   ```

9. **[Extra] Define config.toml Within the YAML File**:

You can create the config.toml file directly within your YAML pipeline using a shell command. Here’s how to do it:

   ```yaml
   - script: |
       cat <<EOF > config.toml
       default_connection_name = "myconnection" 
         
       [connections] 
       [connections.myconnection]
       user = ""
       EOF
     displayName: 'Create Sample File with Multiple Lines'
   ```

For more information on setting Snowflake credentials using environment variables, refer to the [Snowflake CLI documentation](https://docs.snowflake.com/en/developer-guide/snowflake-cli-v2/connecting/specify-credentials#how-to-use-environment-variables-for-snowflake-credentials).

## Full Example Usage

### Configuration File

```toml
default_connection_name = "myconnection"

[connections]
[connections.myconnection]
user = ""
```

### YAML Pipeline

```yaml
trigger:
- main

pool:
  vmImage: ubuntu-latest

steps:
- task: ConfigureSnowflakeCLI@1
  inputs:
    configFilePath: './config.toml'
    cliVersion: 'latest'
  displayName: SnowflakeCliTest

- script: |
    snow --version
    snow connection test
  env:
    SNOWFLAKE_CONNECTIONS_MYCONNECTION_AUTHENTICATOR: 'SNOWFLAKE_JWT'
    SNOWFLAKE_CONNECTIONS_MYCONNECTION_USER: $(SNOWFLAKE_USER)
    SNOWFLAKE_CONNECTIONS_MYCONNECTION_ACCOUNT: $(SNOWFLAKE_ACCOUNT)
    SNOWFLAKE_CONNECTIONS_MYCONNECTION_PRIVATE_KEY_RAW: $(SNOWFLAKE_PRIVATE_KEY_RAW)
    PRIVATE_KEY_PASSPHRASE: $(PASSPHRASE)  # Passphrase is only necessary if private key is encrypted.
```
