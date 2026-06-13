# CodeFree Agent for Zed

This folder contains two ways to use `codefree-o` inside Zed:

1. A local custom agent entry for `~/.config/zed/settings.json` that launches a small ACP shim in front of `codefree-o acp`.
2. A dev Agent Server extension skeleton that Zed can install from this directory.

## Requirements

- Zed with external agent support
- `codefree-o` installed on this Mac
- `codefree-o acp` able to start outside the Codex sandbox

Current machine checks:

- `codefree-o` path: `/usr/local/bin/codefree-o`
- `codefree-o` version: `1.1.0`

## Files

- `bin/run-codefree-acp.sh`: shared launcher used by the custom agent and the dev extension
- `bin/run-codefree-acp.js`: ACP stdio shim that auto-injects `@ui-screenshot-analyzer` when the current request includes an image
- `bin/acp-image-routing.js`: pure routing logic used by the ACP shim and unit tests
- `scripts/build-local-agent-archive.sh`: builds the local archive referenced by `extension.toml`
- `scripts/install-zed-custom-agent.sh`: injects a `codefree-o` custom agent into Zed settings
- `settings.example.jsonc`: copyable Zed settings snippet
- `extension.toml`: Zed Agent Server extension manifest for local dev install

## Immediate Local Use

Run:

```bash
cd /Users/maxwell/Developer/codefree/zed-codefree-agent
./scripts/install-zed-custom-agent.sh
```

That adds this Zed agent entry:

```jsonc
"codefree-o": {
  "type": "custom",
  "command": "/Users/maxwell/Developer/codefree/zed-codefree-agent/bin/run-codefree-acp.sh",
  "args": [],
  "env": {}
}
```

Then open Zed and start a new external agent thread using `codefree-o`.

Image routing behavior:

- If the current request includes an image attachment, the shim prepends `@ui-screenshot-analyzer` before the request reaches `codefree-o`.
- If the current request is text-only, the shim forwards it unchanged.

## Dev Extension Use

Build the local archive:

```bash
cd /Users/maxwell/Developer/codefree/zed-codefree-agent
./scripts/build-local-agent-archive.sh
```

Then in Zed run `zed: install dev extension` and select this directory.

The manifest uses a `file://` archive URL that points at `dist/codefree-o-acp-unix.tar.gz` on this machine.

## Notes

- This is a local-machine integration. The dev extension archive is intentionally tiny and shells out to an already-installed `codefree-o`.
- For marketplace or cross-machine distribution, replace the local `file://` archive with release artifacts that bundle a self-contained launcher or binary.
- Zed's preferred long-term distribution path is now the ACP Registry, not Agent Server extensions. The local custom agent path remains the quickest way to validate the integration.
