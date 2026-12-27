# TrueNAS MCP server: local setup (read-only)

## Source

- Repository: https://github.com/truenas/mcp (official; not the archived `truenas/truenas-mcp`)
- Release `v0.2.5`, commit `a15e7d6fbbf9afdbb46d2b71599c98cf30b3900a`, our branch `workspace-custom`. `origin` is our fork; pushing to `upstream` is disabled
- License: AGPL-3.0-only (`LICENSE`)
- Supports TrueNAS 25.10.0 and newer. Upstream calls it early access: use it at your own risk on a real NAS.
- Local patch: certificate pins and SOCKS work on Node 26 (`packages/server/src/global-dispatcher.ts`). Upstream CI only runs Node 22 and 24.

## Build

Node 22 or newer. Yarn is not installed globally; it is run through `npx` at the pinned version.

```powershell
$env:YARN_ENABLE_SCRIPTS = "false"; $env:YARN_ENABLE_TELEMETRY = "0"
npx -y @yarnpkg/cli-dist@4.10.3 install --immutable --mode=skip-build
npm run build --prefix packages/base
npm run build --prefix packages/server
```

## Owner steps

### 1. Create the read-only user and API key (TrueNAS 25.10)

Menu names are from TrueNAS documentation knowledge and were not checked against your system.

1. Credentials > Users > Add. Username `mcp-readonly`. Enable TrueNAS access and pick the role **Read-Only Admin** (group `truenas_readonly_administrators`). Give it no other group, no SMB, no SSH, no sudo.
2. Open the API Keys screen (Credentials > Users > API Keys, or the user menu at top right > My API Keys), Add, choose user `mcp-readonly`. Copy the key; it is shown once.

The TrueNAS role is the real barrier. `readOnly` in the config is a second one.

### 2. Put the key in `.env`

Copy `.env.example` to `.env` and type the key after `TRUENAS_API_KEY=`. Git ignores `.env`. Never paste the key anywhere else.

### 3. Read the certificate fingerprint

From this PC, in Git Bash (replace `NAS_IP`):

```bash
openssl s_client -connect NAS_IP:443 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256
```

Compare it with the value read on the NAS itself (System > Shell; the file name is the certificate's name under Credentials > Certificates):

```bash
openssl x509 -in /etc/certificates/truenas_default.crt -noout -fingerprint -sha256
```

Both must match.

### 4. Edit `truenas-mcp.config.json`

Set `host` (bare IP or name, optionally `:port`, no `https://`) and `tlsFingerprint`. Keep both `readOnly` values `true`. Never add `apiKey` or `allowSelfSigned`.

On first start the server may add `apiKeyId` (the number before `-` in the key, not a secret) to this file.

## Launch command

```
node --env-file=<server-mcp>\truenas-mcp-server\.env <server-mcp>\truenas-mcp-server\packages\server\dist\cli.js --config <server-mcp>\truenas-mcp-server\truenas-mcp.config.json
```

Environment variable: `TRUENAS_API_KEY`. A variable already set in the parent environment wins over `.env`. Do not run the `init` command: it writes to your home directory.

## What it does and does not do

- Connects only with `https`/`wss`; a host written with a URL scheme is rejected. The certificate is compared with the pin before anything is sent; on a mismatch the socket is destroyed and the system is reported as not connected.
- No telemetry and no update check of its own. It talks only to the configured NAS (and to a proxy if `HTTPS_PROXY`/`ALL_PROXY` name a SOCKS proxy, or `NODE_USE_ENV_PROXY=1`). Keep those unset.
- The key is not logged. Audit events (tool names and arguments) go to stderr unless `auditLog` is set. `--trace` records every MCP message, results included; leave it off.
- `system_update_status` makes the NAS itself check for updates. `vm_console_read` and `vm_logs` ask the NAS for a short-lived token; the read-only role may refuse them.

## Tools available in read-only mode (69)

All other tools (66 changing tools and `new_nas`) are hidden and refused when called.

`system_info`, `system_update_status`, `system_reboot_info`, `audit_log_query`, `audit_config`, `security_config`, `system_general_config`, `system_ntp_status`, `ups_config`, `storage_pool_status`, `storage_pool_topology`, `storage_scrub_history`, `pool_resilver_config`, `pool_resilver_status`, `pool_scrub_tasks_list`, `boot_pool_status`, `storage_list_datasets`, `datasets_quota_report`, `dataset_permissions`, `system_dataset_config`, `disks_list`, `disks_temperature`, `apps_list`, `app_engine_status`, `apps_update_summary`, `app_logs`, `app_catalog_details`, `app_config`, `vms_list`, `vm_logs`, `vm_console_read`, `vm_devices`, `vm_memory`, `vm_guest_addresses`, `iso_download_status`, `container_list`, `alerts_list`, `snapshots_list`, `replication_status`, `replication_topology`, `snapshot_tasks_list`, `cloudsync_tasks_list`, `automated_tasks_list`, `tasks_recent_runs`, `shares_list`, `share_access`, `nfs_clients`, `smb_clients`, `iscsi_list`, `nvmeof_list`, `fc_list`, `users_list`, `directory_services_status`, `privileges_list`, `network_interfaces`, `network_config`, `certificates_list`, `cloud_credentials_list`, `alert_settings`, `reporting_utilisation`, `reporting_disk_io`, `reporting_space_trends`, `reporting_app_vm_usage`, `services_status`, `ha_status`, `system_health_report`, `fleet_compliance_report`, `fleet_health_rollup`, `systems_connection_status`

## Test

No real NAS is contacted; the fake one listens on 127.0.0.1.

```powershell
npm run build --prefix packages/base; npm run build --prefix packages/server
npm test --prefix packages/base
npm test --prefix packages/server
npm run test:dist --prefix packages/server
npm run test:dist --prefix packages/server -- tests/readonly-pinning.spec.ts
```

The last line is the local proof (right fingerprint connects, wrong one gets nothing, changing tools refused).

On Windows some upstream tests fail for platform reasons only (POSIX file modes, `\` paths, case-insensitive environment variable names, no `python3`): 34 in the server's `npm test` and 2 in `test:dist`.

On Windows the server cannot set file mode 0600; protect `.env` with the folder's NTFS permissions.

## Dependency audit

`npx -y @yarnpkg/cli-dist@4.10.3 npm audit -A -R`. At setup time, of the packages the running server loads, only `fast-uri` 3.1.8 had advisories (moderate/low, fixed in 3.1.9; it parses schema URIs, not NAS or user input). The rest are build and test tools, or HTTP-transport parts of the MCP SDK that a stdio server does not load. The lock file is kept as upstream's.
