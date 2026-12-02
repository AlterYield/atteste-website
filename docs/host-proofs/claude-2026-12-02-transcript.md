# Claude host proof — 2026-12-02

- Host: claude.ai (web), Opus 5.5. Attesté added as a connector with the URL `https://mcp.atteste.art/mcp`. Attesté was also published in the Claude Connectors Directory the same day: <https://claude.ai/directory/atteste>.
- Connector serving: revision `atteste-connector-00022-kz8`, git_sha `47221fd`, version 0.5.1.
- Prompt: "Using the Attesté connector, verify this Attesté certificate and tell me what it does and doesn't prove: https://atteste.art/v/3PQTZtzN5AJw1srvkFZT"
- Tool calls, each approved in the claude.ai UI by the account owner: `verify_certificate` (certificate id = the verify link), then `get_provenance_timeline` (`3PQTZtzN5AJw1srvkFZT`).
- The answer reported `seal_valid_identity_unverified`: the seal is valid, but the issuer's identity has not been checked. It also gave the Bitcoin anchor, confirmed 31 May 2026 at 11:51 UTC, and noted that no transfers are recorded.
- The answer stated that the certificate does **not** prove the artist's identity, the authenticity of the work, value, condition or legal ownership.

Screenshots `claude-2026-12-02-1-answer-top.png` and `-2-answer-bottom.png` are cropped to the chat pane: no account name, no other chats.
