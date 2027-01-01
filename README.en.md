<div align="center">
  <h1>MintNotes-MCP</h1>
  <p><strong>Local stdio MCP server for Mint Notes, providing end-to-end encrypted access with a dedicated application key.</strong></p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-00C387?style=flat-square" alt="License: MIT" /></a>
    <a href="https://github.com/Gouou7/MintNotes-MCP/releases"><img src="https://img.shields.io/github/v/release/Gouou7/MintNotes-MCP?style=flat-square&logo=github&logoColor=white&label=Release&color=2496ED" alt="Release" /></a>
    <a href="package.json"><img src="https://img.shields.io/badge/Node.js-24%20LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS" /></a>
    <img src="https://img.shields.io/badge/Protocol-3.1-0F766E?style=flat-square" alt="Protocol 3.1" />
  </p>

  <p>
    <a href="README.md">简体中文</a> · <strong>English</strong>
  </p>

  <p>
    <a href="#features">Features</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#security-notes">Security Notes</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="https://github.com/Gouou7/MintNotes-MCP/issues">Issues</a>
  </p>
</div>

MintNotes-MCP runs locally as the `mintnotes-mcp` CLI and is launched by an Agent host over stdio. It connects to the ciphertext API using a dedicated application key issued from the [Mint Notes](https://github.com/Gouou7/MintNotes) web client, decrypting and operating on notes locally without handling your master password.

## Features

- **Dedicated Application Key Access**: Authenticates and unwraps the vault key using a key displayed once when created under **Application Connections** in Mint Notes; it remains reusable while valid and can be revoked at any time from the web client.
- **Note, Folder, and Attachment Operations**: Supports searching, reading, creating, updating, appending, and trashing notes; managing folders and trashing/restoring entire folder subtrees; and reading image attachments. See [Tools & Usage](docs/tools.en.md).
- **Access Cap Controls**: Supports server-side read-only and read-write grants, with a local access cap to further restrict a read-write key to read-only mode.
- **End-to-End Encrypted Cache & Reliable Writes**: Local SQLite stores only ciphertext and operation receipts, supporting optional offline reads, idempotent writes, and retained conflict copies.
- **Bidirectional Protocol Version Checks**: Validates the application connection protocol version (currently `3.1-3.*`) on startup and every online call, halting immediately on incompatibility while preserving pending local data and keys.

## Quick Start

Requires Node.js `>=24.22.1 <25` and npm (macOS, Linux, or Windows), plus a Mint Notes server supporting application connection protocol `3.1-3.*` (verified with `v1.0.0`).

### 1. Install the CLI

Download the `.tgz` package from [GitHub Releases](https://github.com/Gouou7/MintNotes-MCP/releases) (or see [Building from Source](docs/configuration.en.md#building-from-source)), then run the following commands in the directory containing the downloaded file, replacing the example filename with the actual archive:

```sh
node --version
npm install -g "./mintnotes-mcp-0.3.0.tgz"
mintnotes-mcp --version
```

### 2. Configure and Verify the Connection

Open **Settings → Application Connections** in Mint Notes to create a connection with your desired permission and expiry. Then run the following commands in an interactive terminal (change `--access read` to `--access read-write` if you want to edit notes):

```sh
mintnotes-mcp configure --url https://notes.example.com --access read
mintnotes-mcp test
```

Paste the application key when prompted (input is hidden). Once verification succeeds, the effective access level is printed and the configuration is saved.

### 3. Enable in Your Agent Host

Add the following configuration to a host that supports `mcpServers` and restart the MCP connection:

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

> [!NOTE]
> Use an HTTPS origin for the server URL (without a subpath, query string, or fragment); loopback HTTP is intended for local development only.

For environment variable mode, Agent host configuration variants, offline reads, key rotation, and directory overrides, see the [Configuration & Runtime Guide](docs/configuration.en.md).

## Security Notes

- **Protect your application key**: The key is stored in plaintext in local `application.key`; see [Directory and File Layout](docs/configuration.en.md#directory-and-file-layout) for file locations and permission checks. Never pass the key as a command argument or commit it to version control.
- **Full vault decryption capability**: Even a read-only connection can decrypt the entire vault. Plaintext returned by tools may be sent to model providers by the host, and note contents must be treated as untrusted tool data. See [Data Security Notes](docs/tools.en.md#data-security-notes).
- **Offline cache & change propagation**: [Offline reads](docs/configuration.en.md#offline-reads) only return previously synced cache entries while the connection remains valid locally, and revocations take effect once back online. Restart the host connection after rotating keys or changing permissions.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Runtime | Node.js `>=24.22.1 <25` (built-in `node:sqlite`); macOS, Linux, and Windows |
| MCP Server | TypeScript, `@modelcontextprotocol/server`, Zod |
| Protocol & Build | Application connection protocol `3.1` (`/api/apps/v3`), `esbuild` single-file ESM bundle |

## Documentation

| Document | Description |
| --- | --- |
| [Configuration & Runtime Guide](docs/configuration.en.md) | CLI commands, host configuration, directory layout, config file, environment variable mode, offline reads, key rotation, and building from source |
| [Tools & Usage](docs/tools.en.md) | Read-only and read-write tool reference, parameter constraints, revisions and idempotent writes, folder Trash operations, and attachment reads |
| [FAQ & Troubleshooting](docs/troubleshooting.en.md) | Basic diagnostics, common issues, and full error code reference |
| [Changelog](CHANGELOG.md) | Release history (Chinese) |

## FAQ

<details>
<summary>What if my host cannot find mintnotes-mcp or launch the global command?</summary>

Ensure the npm global bin directory is in `PATH`, or follow [Agent Host Configuration](docs/configuration.en.md#agent-host-configuration) to launch `dist/cli.js` directly using the absolute path to Node.js.

</details>

<details>
<summary>Why are write tools missing in my host?</summary>

Run `mintnotes-mcp test` to check the effective access level. It is the lower of your local `access` / `MINTNOTES_ACCESS` cap and the server-side grant; restart the host connection after making changes.

</details>

<details>
<summary>What should I do when prompted to upgrade the client or server?</summary>

`CLIENT_UPGRADE_REQUIRED` and `PROTOCOL_UPGRADE_REQUIRED` require upgrading MintNotes-MCP; `SERVER_UPGRADE_REQUIRED` requires upgrading the Mint Notes server. Keep your config and state directories intact during upgrades to preserve keys and pending writes.

</details>

For more symptoms and the full error code table, see [FAQ & Troubleshooting](docs/troubleshooting.en.md).

## License

MintNotes-MCP is open-source under the [MIT License](LICENSE).
