# Phase 0 changes: stop the exposure

Implements Phase 0 of `pulseforge-architecture-review.md` (sections 3.1 to 3.4 and 4.5).

## What changed

| Review item | Change | Where |
|---|---|---|
| 3.1 Unauthenticated API on all interfaces | Binds to `127.0.0.1` by default. Any other `PULSEFORGE_HOST` requires `PULSEFORGE_TOKEN` (24+ characters, URL-safe), or the server refuses to start. Requests with a non-loopback `Host` header are rejected to stop DNS-rebinding attacks. With a token set, every request needs the token: `?token=` on the first page load sets an HttpOnly, SameSite=Strict cookie, and API calls accept the cookie or a Bearer header. | `server.ts`, `src/server/security/httpAccess.ts` |
| 3.2 User-supplied JMX executed unchecked | Rejects JMX containing scripting, OS-process, Java, include, result-file, and non-HTTP sampler elements (JSR223, BeanShell, JavaSampler, OSProcessSampler, IncludeController, ResultCollector, JDBC, FTP, LDAP, TCP, mail, JMS, and others). Rejects DOCTYPE and ENTITY declarations (XXE). Checked on import, save, preview, batch import, and run start. | `src/server/security/jmxGuard.ts` |
| 3.3 Unrestricted target URLs (SSRF) | Every endpoint, the scenario target, and every host inside the JMX (`HTTPSampler.domain`, `HTTPSampler.proxyHost`) is checked before a run. Loopback, private, link-local (including cloud metadata), CGNAT, and multicast addresses are blocked unless the host is on `allowedTargetHosts`. Hostnames are resolved and every returned address is checked. JMX host names that use variables are rejected. | `src/server/security/targetPolicy.ts`, `server.ts` |
| 3.4 Settings accept any value | `PUT /api/settings` rejects unknown keys and out-of-range numbers, limits `jmeterHomePath` to a single line of at most 500 characters, and validates model names and host lists. New setting `allowedTargetHosts`. | `src/server/security/settingsPolicy.ts`, `server.ts`, `src/server/db.ts`, `src/shared/types.ts` |
| 4.5 Bench targets in production | `/api/bench/*` routes are registered only when `NODE_ENV` is not `production`. | `server.ts` |

Also fixed while wiring this in: the run route now catches errors from `startRun`. Before, an error thrown inside the async handler was not caught by Express 4 and could crash the process on Node 22.

## Defaults

- `allowedTargetHosts` is `["127.0.0.1", "localhost"]` in development and `[]` in production.
- In production, the built-in sample library (which targets `127.0.0.1:3000/api/bench/*`) will fail its SSRF check until you add `127.0.0.1` to the allow-list. This is intended.

## How to run

```bash
# Local only (default)
npm run dev

# Reachable from another machine, with access control
PULSEFORGE_HOST=0.0.0.0 PULSEFORGE_TOKEN=$(openssl rand -hex 24) npm run dev
# Then open http://<host>:3000/?token=<the token> once.
```

## Verification

- `node --test tests/security/security.test.ts`: 30 unit tests pass. They cover the JMX guard (including case-insensitive matches and embedded hosts), address classification for IPv4, IPv6, and mapped addresses, target URL policy with a stubbed resolver, settings validation, Host-header matching, constant-time token comparison, and cookie parsing.
- Type-check of the new modules, `server.ts`, and `db.ts`: no errors beyond missing third-party type packages, which are absent because dependencies could not be installed in the build sandbox.

## Not verified (needs a real run)

- The server has not been started. The access-control middleware, cookie exchange, and route wiring have been read but not executed against Express.
- JMeter has not been run against the guarded plans. Confirm that a normal plan from the app still runs end to end.
- `npm install` and the Vite build have not been run.

## Known gaps left for later phases

- **DNS rebinding:** the target check resolves the host once, before the run. The engine can still resolve it again later. The full fix (connect to the pre-resolved address) is in Phase 1.
- **`jmeterHomePath`:** the setting is length-checked only. The server does not yet confine it to a known directory. Phase 1 item 10 covers pinned downloads; confining this path is a follow-up.
- **No UI for `allowedTargetHosts`:** users can edit it through `PUT /api/settings` only. A field belongs in Settings > Engine.
- **Deny-list, not allow-list:** the JMX guard blocks known-dangerous elements. An allow-list of the elements PulseForge itself generates is the stronger control.
- **Token in cookie:** the cookie holds the token itself. That is acceptable for a local tool; a session ID would be better if this is ever hosted.
