# Security

Dime is in invite-only beta and develops on the `dev` branch; there are no versioned releases. Only the current `dev` branch receives fixes.

## Reporting

For sensitive reports — anything that exposes data, keys, or another user — do not open a public issue. Contact the maintainer through the channel your beta invite came through. For everything else, open a regular issue.

## Threat model notes for self-hosters

- The backend is a local-first application. Provider keys and the Hugging Face token live in `backend/.env` on your machine and are never sent anywhere except the providers they authenticate to. Never commit `.env`; the repository CI scans for secrets.
- The analyst executes Python inside a bubblewrap sandbox on Linux when `bwrap` is installed: no network, host mounts read-only, only the thread workspace and a private `/tmp` writable, with CPU, memory, and process hard limits. Without `bwrap` the host degrades to unconfined execution by default — install it, or set `DIME_PY_SANDBOX=required` to fail closed instead. SQL against the warehouse is read-only. Both are defense-in-depth for a single-user local deployment, not a multi-tenant boundary. Do not expose the backend port to a network you do not trust.
- The frontend talks to the backend at the URL you configure; there is no authentication between them beyond the owner token model. Run both on the same machine or a private network.
