# Configuration & Runtime Guide

[Back to README](../README.en.md) · [Tools & Usage](tools.en.md) · [FAQ & Troubleshooting](troubleshooting.en.md) | [简体中文](configuration.md)

This guide covers `mintnotes-mcp` CLI commands, Agent host configuration, config and state directory layouts, configuration file and environment variable modes, offline reads, key rotation, and building packages from source.

## Table of Contents

- [CLI Commands](#cli-commands)
- [Agent Host Configuration](#agent-host-configuration)
- [Directory and File Layout](#directory-and-file-layout)
- [Configuration File and Access Cap](#configuration-file-and-access-cap)
- [Environment Variable Mode](#environment-variable-mode)
- [Offline Reads](#offline-reads)
- [Rotating Keys](#rotating-keys)
- [Building from Source](#building-from-source)

---

## CLI Commands

| Command | Description |
| --- | --- |
| `mintnotes-mcp configure [--url <url>] [--access read\|read-write]` | Prompts in an interactive terminal for the server URL, local access cap, and hidden application key; writes config and key files after online verification succeeds. |
| `mintnotes-mcp serve [--offline-reads]` | Starts the stdio MCP server; pass `--offline-reads` to enable offline reads for the current process. |
| `mintnotes-mcp test` (alias: `--test`) | Verifies authorization and protocol compatibility online using a temporary directory and prints the effective access level without reading or writing the local offline cache. |
| `mintnotes-mcp --version` (short: `-v`) | Prints the full build version string. |
| `mintnotes-mcp --help` (short: `-h`) | Prints command usage. |

> [!NOTE]
> CLI builds created from the `v0.2.0` tag do not include the `test` subcommand yet. Run `mintnotes-mcp --help` to check whether your installed version supports it, and install a newer build if needed.

---

## Agent Host Configuration

Add the standard configuration to a host that supports `mcpServers` and restart the MCP connection:

```json
{
  "mcpServers": {
    "mint-notes": {
      "command": "mintnotes-mcp",
      "args": ["serve"]
    }
  }
}
```

Common adjustments:

- **Enable offline reads**: Append `"--offline-reads"` to `args`, for example `["serve", "--offline-reads"]`.
- **Use environment variable mode**: Inject `MINTNOTES_URL` and `MINTNOTES_APPLICATION_KEY` (plus optional `MINTNOTES_ACCESS`, `MINTNOTES_CONFIG_DIR`, and `MINTNOTES_STATE_DIR`) via `env` in the host config. See [Environment Variable Mode](#environment-variable-mode).
- **Host does not inherit npm global `PATH`**: On some hosts (including Windows hosts that cannot run npm shims directly), set `command` to the absolute path of Node.js and set `args` to the absolute path of `mintnotes-mcp/dist/cli.js` under `npm root -g` followed by `"serve"`. See [FAQ & Troubleshooting](troubleshooting.en.md#mintnotes-mcp-not-found-or-host-cannot-launch-the-global-command).

Restart the MCP connection in your host after modifying the config file, key, or access cap.

---

## Directory and File Layout

Default paths are listed below and can be overridden with the absolute-path environment variables `MINTNOTES_CONFIG_DIR` and `MINTNOTES_STATE_DIR`:

| Platform | Default Config Directory | Default State Directory |
| --- | --- | --- |
| macOS | `$XDG_CONFIG_HOME/mintnotes-mcp` (`~/.config/mintnotes-mcp` if unset) | `~/Library/Application Support/MintNotes-MCP` |
| Linux | `$XDG_CONFIG_HOME/mintnotes-mcp` (`~/.config/mintnotes-mcp` if unset) | `$XDG_STATE_HOME/mintnotes-mcp` (`~/.local/state/mintnotes-mcp` if unset) |
| Windows | `$XDG_CONFIG_HOME/mintnotes-mcp` (`~/.config/mintnotes-mcp` if unset) | `%LOCALAPPDATA%\MintNotes-MCP` (`%USERPROFILE%\AppData\Local\MintNotes-MCP` if unset) |

File responsibilities and security boundaries:

- `config.json` (config directory): Stores the server URL, local access cap, and offline reads flag. Written atomically with mode `0600` on Unix.
- `application.key` (config directory): Stores the plaintext application key separately. Written atomically with mode `0600` on Unix; reading rejects symlinks and permissions accessible to group or other users.
- State directory: Stores the end-to-end encrypted SQLite cache, pending write queue, and cross-process mutex lock files.

Keep `application.key` safe. Never pass it as a command argument or commit it to version control.

---

## Configuration File and Access Cap

Example `config.json`:

```json
{
  "url": "https://notes.example.com",
  "access": "read",
  "offlineReads": false
}
```

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `url` | string | Required | Mint Notes server HTTPS origin (no subpath, query string, or fragment); loopback HTTP is for local development only. |
| `access` | `"read" \| "read-write"` | `"read-write"` | Local access cap. Effective access is the lower of this cap and the server-side grant. |
| `offlineReads` | boolean | `false` | Whether offline reads are enabled. |

If `config.json` or `application.key` changes while the server is running, online calls return `CONFIG_CHANGED`. Restart the MCP connection in your host after changing configuration.

---

## Environment Variable Mode

Environment variable mode lets an Agent host manage credentials centrally. Whenever either `MINTNOTES_URL` or `MINTNOTES_APPLICATION_KEY` is set, the CLI enters environment variable mode and ignores `config.json`.

| Environment Variable | Required | Description |
| --- | --- | --- |
| `MINTNOTES_URL` | Paired with key | Mint Notes server HTTPS origin. |
| `MINTNOTES_APPLICATION_KEY` | Paired with URL | Application connection key issued from the Mint Notes web client. |
| `MINTNOTES_ACCESS` | Optional | Local access cap (`read` or `read-write`) to further restrict effective access. |
| `MINTNOTES_CONFIG_DIR` | Optional | Overrides the default config directory (must be an absolute path). |
| `MINTNOTES_STATE_DIR` | Optional | Overrides the default state directory (must be an absolute path). |

If only one of `MINTNOTES_URL` or `MINTNOTES_APPLICATION_KEY` is set, startup or `test` fails with `ENV_PAIR_REQUIRED`.

---

## Offline Reads

Offline reads are disabled by default and can be enabled in either way:

- **Config file mode**: Set `"offlineReads": true` in `config.json`.
- **CLI flag** (works in both credential modes): Start with `mintnotes-mcp serve --offline-reads`.

Notes:

- Offline responses include `offline` and `lastSyncedAt` fields.
- Only previously synced local cache entries whose connection remains valid locally can be read.
- Revocations are only discovered after reconnecting; new writes require online verification.

---

## Rotating Keys

1. Create a new key under **Settings → Application Connections** in the Mint Notes web client.
2. Re-run `mintnotes-mcp configure` (note: reconfiguring resets `offlineReads` to `false`), or update the environment variables injected by your host.
3. Restart the host MCP connection and run `mintnotes-mcp test` to confirm the new connection works.
4. Once confirmed, revoke the old connection in the Mint Notes web client.

---

## Building from Source

Packaging from source additionally requires Git, `pnpm@11.9.0`, npm, and Node.js `>=24.22.1 <25`.

```sh
git clone https://github.com/Gouou7/MintNotes-MCP.git
cd MintNotes-MCP
pnpm install --frozen-lockfile
pnpm package
```

`pnpm package` automatically builds the bundle and writes a `.tgz` package in the current directory. Install it globally following the [Installation steps](../README.en.md#1-install-the-cli):

- Stable tag `v0.3.0` produces `mintnotes-mcp-0.3.0.tgz`.
- Development builds with a commit suffix produce files such as `mintnotes-mcp-0.3.0+g1a2b3c4.tgz`.
- The package version preserves the suffix, and `mintnotes-mcp --version` prints the full build version.
