# Security

Dime runs on one analyst’s machine. The application is open source. Access to the maintained NBA warehouse is separate. Fixes land on `dev` and ship on `main`.

## Reporting

For sensitive reports, use [GitHub private vulnerability reporting](https://github.com/mythiipanda/dime/security/advisories/new) if available or contact the maintainer privately. Keep credentials, private data, screenshots of real work and logs containing prompts out of public issues. Report ordinary bugs with a small, sanitized reproduction.

## Local trust boundary

- Keep both servers on loopback. The browser stores a workspace identity. This separates records but offers no login or protection from other clients with access to the host. Put authentication and transport security in front of both servers if you operate them on a private network.
- Keep `backend/.env`, browser storage, `backend/data/`, local databases, run traces and downloaded snapshots private. Back up saved work before changing browser profiles, clearing site data or moving machines. Treat a shared link as access to its contents for anyone who can reach the host.
- Connecting a model lets it receive prompts, results, saved work and relevant extracts from **all** of your projects. Removing the current view from a prompt leaves saved sources searchable. Check your provider’s terms before using restricted material.
- A refresh saves a new local version. The agent can update local notebooks and pins. [External exports](INTEGRATIONS.md) require separate credentials and confirmation of the destination and content. Leave write credentials unset until needed. Review spreadsheets, links and documents from other people before using them.
- In [Dime for Mac](desktop/README.md), Keychain credentials apply to all workspaces on the same Mac account. The app uses a new session credential each time it starts. Open only trusted `.dimework` files. They contain unencrypted data and history. Imported copies start with the model and NBA warehouse off and can use configured connections.
- Local film files stay on the device. Filenames, sizes, modification times, links, observations and timecodes are part of the project. Check saved queries and filters before sharing templates. They can contain private values even when the results are omitted.
- Treat generated Python as code running with local privileges unless you require isolation. On Linux, install bubblewrap and set `DIME_PY_SANDBOX=required` to refuse execution without it. The default `auto` can run without isolation if `bwrap` is absent. The sandbox disables networking, mounts host files read-only and allows writes in the thread workspace and a private temporary directory. The warehouse connection is read-only.
- macOS cannot enforce a hard address-space limit for this tool. Setting `DIME_PY_RLIMIT_MEMORY_MB` there makes Python execution fail closed. Use Linux if you need this limit.
