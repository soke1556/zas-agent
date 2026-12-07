# Installing zas-agent in Cline

These steps are for an AI agent (such as Cline) that sets up zas-agent for a
user. zas-agent is an MCP server that sends files and notes to the user's
Zas channels (https://zas.red) and reads items back. It runs locally over
stdio. It needs no API key: the user approves the agent in their browser.

## Requirements

- Node.js 22 or newer (`node --version`). If it is missing or older, ask the
  user to install Node.js LTS from https://nodejs.org/en/download, then
  continue.
- A Zas account. The user signs in at https://zas.red during pairing. A free
  account is enough.

## 1. Add the server to Cline's MCP settings

Add this entry to `mcpServers` in Cline's own `cline_mcp_settings.json`. Keep
the other entries as they are. Edit the file that Cline reads. Do not create a
new file in another folder:

- Recent Cline versions: `~/.cline/data/settings/cline_mcp_settings.json`
  (Windows: `%USERPROFILE%\.cline\data\settings\cline_mcp_settings.json`).
- Older Cline versions in VS Code: `cline_mcp_settings.json` under the
  extension's global storage folder
  (`.../globalStorage/saoudrizwan.claude-dev/settings/`).

If you are not sure, the user can open it from Cline: MCP Servers →
Configure → Configure MCP Servers.

macOS, Linux and WSL:

```json
{
  "mcpServers": {
    "zas": {
      "command": "npx",
      "args": ["-y", "zas-agent@latest", "--profile", "cline"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

Windows:

```json
{
  "mcpServers": {
    "zas": {
      "command": "cmd",
      "args": ["/d", "/c", "npx", "-y", "zas-agent@latest", "--profile", "cline"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

Use `@latest` as shown. The first start downloads the package and can take a
minute. `--profile cline` keeps this identity apart from a Claude Code or
Codex identity on the same machine.

The server starts before it is paired. Until pairing finishes, the other
tools answer `not_paired`. That message suggests `npx -y zas-agent pair`.
Do not run that command as written: without `--profile cline` it pairs a
different profile. Use step 2.

## 2. Pair the agent with the user's Zas account

After you save the settings, check that the `zas` server shows as connected
in Cline. Then do the pairing yourself with the `zas_pair` tool. Do not hand
these steps to the user:

1. Call `zas_pair` with no arguments. It returns a URL.
2. Give the URL to the user. They open it signed in to Zas, name the agent,
   choose the channels it may use (sending is on by default, reading is a
   separate switch) and approve.
3. Call `zas_pair` again. It says whether the approval arrived.
4. If the page showed the user a code, ask the user for it and call
   `zas_pair` with `code` set to that code.
5. Call `zas_status`. It lists the channels the agent may send to or read.

The link expires after ten minutes. If it expires, call `zas_pair` again for a
new one.

Alternative: the user can pair from a terminal on the same machine, with the
same profile, before step 1:

```
npx -y zas-agent@latest pair --profile cline
```

On Windows, use `npx.cmd` in place of `npx`. The command waits until the user
approves in the browser, and it may ask for the code from the page.

## 3. Check that it works

Ask the server to send a short note, for example with `zas_send_note` to a
channel that `zas_status` listed. The note appears in the user's Zas apps
with the agent mark.

## Notes

- No environment variables are needed. Do not set `ZAS_ALLOW_INSECURE_DEV`.
- The agent's keys live in `~/.zas/agent/cline/` (Windows:
  `%USERPROFILE%\.zas\agent\cline\`), protected by the OS secret store.
- To remove the agent, the user revokes it in Zas (Settings → Agents → the
  agent → Revoke), then deletes the `zas` entry from the MCP settings.
- Full documentation: [README.md](README.md).
