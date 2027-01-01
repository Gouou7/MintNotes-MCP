# FAQ & Troubleshooting

[Back to README](../README.en.md) · [Configuration & Runtime Guide](configuration.en.md) · [Tools & Usage](tools.en.md) | [简体中文](troubleshooting.md)

This document provides basic diagnostics, common issue resolutions, and the full error code reference for `mintnotes-mcp`.

## Table of Contents

- [Basic Diagnostics](#basic-diagnostics)
- [Common Issues](#common-issues)
- [Error Code Reference](#error-code-reference)

---

## Basic Diagnostics

When you run into connection or startup issues, run these two commands in a terminal first:

```sh
mintnotes-mcp --version
mintnotes-mcp test
```

If terminal checks pass but the Agent host still fails to connect, check the host logs for each item below:

- Whether the host's Node.js version satisfies `>=24.22.1 <25`.
- Whether the host can locate the `mintnotes-mcp` executable.
- Whether `MINTNOTES_CONFIG_DIR` and `MINTNOTES_STATE_DIR` in the host process match your terminal.
- Whether the host injects `MINTNOTES_URL`, `MINTNOTES_APPLICATION_KEY`, or `MINTNOTES_ACCESS`, overriding the config file.

---

## Common Issues

### `mintnotes-mcp` not found or host cannot launch the global command

- Verify that the npm global bin directory is in `PATH`.
- If the host cannot resolve the global command (including some Windows hosts that cannot run npm shims directly), set `command` in the host config to the absolute path of Node.js and set `args` to the absolute path of `mintnotes-mcp/dist/cli.js` under `npm root -g` followed by `"serve"`.

### Only read access works; write tools do not appear in the host

- Run `mintnotes-mcp test` to check the effective access level.
- Check both the server grant under **Settings → Application Connections** in Mint Notes and the local `access` field in `config.json` or `MINTNOTES_ACCESS` env var.
- Effective access is the lower of the two; restart the MCP connection in your host after updating configuration.

### `test` fails as an unknown command or argument error

- CLI builds created from the `v0.2.0` tag do not include the `test` subcommand yet.
- Run `mintnotes-mcp --help` to check whether your current version supports `test`, and install a newer build if needed.

### Calls fail after editing config or rotating keys

- When a running `serve` process detects changes to `config.json`, `application.key`, or the offline reads flag, it returns `CONFIG_CHANGED` and refuses to continue using the stale configuration.
- Restart the MCP connection in your host to load the new configuration.

---

## Error Code Reference

| Error Code | Cause & Resolution |
| --- | --- |
| `CONFIG_UNAVAILABLE` | Unable to read `config.json` or `application.key` in the config directory. Check the resolved config directory, or re-run `configure` with the same directory settings. |
| `INVALID_CONFIG` | `config.json` is malformed or missing a valid `url` or `offlineReads` field. Fix the file or re-run `configure`. |
| `INVALID_CONFIG_DIR` | `MINTNOTES_CONFIG_DIR` is not an absolute path. Set an absolute path or unset it. |
| `INVALID_STATE_DIR` | `MINTNOTES_STATE_DIR` is not an absolute path. Set an absolute path or unset it. |
| `INSECURE_KEY_PERMISSIONS` | On Unix, `application.key` is not a regular file, is a symlink, or is accessible by group/other users. Set its permissions to `0600`; if it is a symlink, recreate the config. |
| `ENV_PAIR_REQUIRED` | Only one of `MINTNOTES_URL` or `MINTNOTES_APPLICATION_KEY` is set. Provide both together, or remove both to use the config file. |
| `TTY_REQUIRED` | `configure` was run in a non-interactive terminal. Run it in an interactive terminal. |
| `INVALID_SERVER_URL` | Server URL is invalid. Use an HTTPS origin (or loopback HTTP for local development) and remove subpaths, query strings, and fragments. |
| `NETWORK_UNAVAILABLE` | Unable to reach the Mint Notes server. Check host network access, service health, DNS, TLS certificates, and reverse proxy; application API requests cannot rely on redirects. |
| `INVALID_APPLICATION_KEY` | Application key format is invalid. Ensure you pasted the full key issued by the web client. |
| `APPLICATION_INVALID` | The server rejected the connection credentials. Confirm that the server URL matches the key. |
| `APPLICATION_REVOKED` | The application connection was revoked in the web client. Issue a new key and update local config or host environment variables. |
| `APPLICATION_EXPIRED` | The application connection expired or exceeded its idle timeout. Issue a new key and update your configuration. |
| `CLIENT_UPGRADE_REQUIRED`, `PROTOCOL_UPGRADE_REQUIRED` | This MCP client is incompatible with the server protocol. Upgrade MintNotes-MCP while keeping keys and pending writes in your config and state directories. |
| `SERVER_UPGRADE_REQUIRED` | The server's application connection protocol version is too old. Upgrade the Mint Notes server while keeping keys and pending writes in your config and state directories. |
| `OFFLINE_CACHE_MISSING` | The requested data is not available in the local cache while offline. Reconnect to sync or read it online before retrying offline. |
| `OFFLINE_WRITE_DISABLED` | New writes are not supported while offline. Reconnect and retry. |
| `LOCAL_READ_ONLY` | Local configuration restricts this connection to read-only and blocks write calls. Adjust `access` / `MINTNOTES_ACCESS` and restart if write access is intended. |
| `CONFIG_CHANGED` | Config file or key changed after the server started. Restart the MCP connection in your host. |
| `FOLDER_PREVIEW_CHANGED`, `FOLDER_STATE_CHANGED` | Folder state, members, or revisions changed. Check actual progress first, then re-preview and confirm again. |
| `FOLDER_PENDING` | There are pending writes in the folder or an overlapping folder operation. Inspect and resolve the original operation with `mint_notes_status`. |
| `FOLDER_NOT_FOUND`, `FOLDER_CYCLE`, `NAME_CONFLICT` | Verify the current parent, sibling names, and revision. Resolve broken parent chains or name conflicts before restoring. |
| `SYNC_EPOCH_CHANGED` | The server switched sync epochs. Check actual folders and completed items, then re-preview any remaining operations. |
| `CACHE_VERSION_UNSUPPORTED` | The local state directory was previously opened by a newer client. Use an MCP version supporting that cache format and keep the existing state directory to resume pending operations. |
