# MCP gateway: remote access for the claude.ai connector

Research and design for the gateway's remote access (spec section 6, Access): how custom MCP connectors authenticate, and how Supabase Auth acts as the OAuth provider. Researched 19 Nov 2026 from the official docs linked below. Re-check them before the deploy, since the Supabase OAuth server is in beta.

## Short answers

1. **How claude.ai custom connectors authenticate today.** OAuth 2.0 with the authorization code flow and S256 PKCE, where Claude is the OAuth client. Claude gets its client identity in one of three ways: its hosted Client ID Metadata Document (CIMD), Dynamic Client Registration (DCR), or a client ID you register and type in yourself. A fixed `Authorization` header ("Request headers") also exists, but it is a beta that only some organizations get. Claude has no `client_credentials` (machine-to-machine) grant.
2. **What the MCP server must expose.** A `401` with `WWW-Authenticate: Bearer resource_metadata="…"` on unauthenticated `/mcp` requests. A protected resource metadata document (RFC 9728) whose `resource` is exactly the URL entered in Claude and whose first `authorization_servers` entry is the issuer. Validation of every access token: signature, issuer, audience, expiry. No forwarding of the token to anything else.
3. **Can Supabase Auth be the authorization server?** Yes, with two caveats. Its OAuth 2.1 server is **in beta**, and it does not bind tokens to a resource (no RFC 8707): every token carries `aud: "authenticated"`, the same audience as a normal web sign-in. The gateway makes up for this by also requiring the token's `client_id` to be the OAuth client registered for Claude, and its `sub` to be the owner.

## Findings

### Claude custom connectors

From [Authentication for connectors](https://claude.com/docs/connectors/building/authentication) and [Add a connector that isn't in the directory](https://claude.com/docs/connectors/custom/add-unlisted):

- **Supported types.** `oauth_dcr` (RFC 7591), `oauth_cimd`, Anthropic-held client credentials (for directory listings only), `static_headers` (beta, limited organizations), and `none`. Custom connectors work on Free, Pro, Max, Team and Enterprise plans.
- **OAuth client options in the "Add custom connector" dialog:**
  - "Use Claude's published identity": CIMD. This needs the authorization server to advertise `client_id_metadata_document_supported: true` and `none` in `token_endpoint_auth_methods_supported`.
  - "Register automatically": DCR. This needs a `registration_endpoint`.
  - "Use your own OAuth client": you enter a client ID you registered, and leave the secret blank unless the server needs one.
- **Callback URL** for claude.ai web, Desktop and mobile: `https://claude.ai/api/mcp/auth_callback`. Claude Code uses a loopback redirect on a random port, so the server has to match redirects without the port.
- **Discovery.** A `401` is required to start sign-in, because Claude ignores `WWW-Authenticate` on a `200`. The metadata's `resource` must equal the entered URL exactly, path included. Claude uses only the first entry of `authorization_servers`. Without a `resource_metadata` pointer, Claude probes `/.well-known/oauth-protected-resource/<path>` and then `/.well-known/oauth-protected-resource`.
- **Scopes.** Claude requests the `scope` from the `401` challenge, or else the metadata's `scopes_supported`. It adds `offline_access` when the authorization server lists it.
- **PKCE.** Claude always sends `code_challenge_method=S256`. The authorization server should advertise `code_challenge_methods_supported: ["S256"]`.
- **Refresh.** Claude refreshes when it gets a `401`, and also up to five minutes before expiry. A dead refresh token must answer `invalid_grant`, and public clients must have their refresh tokens rotated.
- **Latency.** Claude allows 10 seconds for discovery, registration and token calls, and 30 seconds for refresh.
- **Network.** Anthropic's traffic comes from `160.79.104.0/21` ([IP addresses](https://platform.claude.com/docs/en/api/ip-addresses)). The authorization server's discovery requests come from the same range.
- **Request headers** (`static_headers`) are a beta for a limited set of organizations, and the dialog shows nothing if yours is not included. On an OAuth connection, `Authorization` cannot be set as a custom header.

### MCP authorization spec (2025-11-25)

From [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization):

- MCP servers **must** implement [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) protected resource metadata, with at least one `authorization_servers` entry.
- Authorization servers must offer [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414) or OpenID Connect discovery. Clients refuse to proceed if `code_challenge_methods_supported` is missing.
- Client registration, in priority order: a pre-registered client, then CIMD ([draft](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-client-id-metadata-document-00)), then DCR ([RFC 7591](https://www.rfc-editor.org/rfc/rfc7591)).
- Clients **must** send the `resource` parameter ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)). Servers **must** validate that a token was issued for them ("audience"), answer invalid or expired tokens with `401`, and **must not** pass a received token through to upstream APIs.
- Use `403` (with `insufficient_scope`) when the token is valid but not allowed.

### Supabase Auth OAuth 2.1 server

From [OAuth 2.1 Server](https://supabase.com/docs/guides/auth/oauth-server), [Getting started](https://supabase.com/docs/guides/auth/oauth-server/getting-started), [OAuth flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows) and [MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication):

- **Status.** "OAuth 2.1 server is in beta and available on all Supabase plans." There is no extra charge, and sign-ins count toward MAUs.
- **Enabling it.** Dashboard › Authentication › OAuth Server. The authorization path, for example `/oauth/consent`, is joined to the Site URL. The app's consent page ([built](#consent-page-built)) reads `authorization_id` from the URL and calls `supabase.auth.oauth.getAuthorizationDetails`, then `approveAuthorization` or `denyAuthorization`, and sends the browser to the `redirect_url` that comes back.
- **Clients.** Register them by hand under Authentication › OAuth Apps, as public (`none`) or confidential (`client_secret_basic` / `client_secret_post`), or turn on DCR (optional). Redirect URIs must match exactly, with no wildcards or port-agnostic matching. CIMD is not mentioned.
- **Endpoints.** The issuer is `https://<ref>.supabase.co/auth/v1`. Discovery is at `/.well-known/oauth-authorization-server/auth/v1` (the RFC 8414 path insertion that Claude tries first), and the JWKS at `/auth/v1/.well-known/jwks.json`.
- **Tokens.** Access tokens are JWTs with `iss` set to the issuer, `aud: "authenticated"`, `sub` (the user id), `role` and `client_id`. They last 3,600 seconds by default, and refresh tokens rotate. Authorization codes last 10 minutes, are single use and are bound to PKCE.
- **Signing.** HS256 is the default. The docs recommend asymmetric keys (RS256 or ES256) so that third parties can verify tokens through the JWKS, and require them for `openid` ID tokens.
- **Scopes.** Only `openid`, `email` (the default), `profile` and `phone` exist. Custom scopes are not supported yet.
- **Resource indicators.** Not supported. FastMCP's Supabase integration has the same finding, so it checks `aud: "authenticated"` and warns at startup ([FastMCP Supabase](https://gofastmcp.com/docs/integrations/supabase)). A Custom Access Token Hook can rewrite `aud` ([getting started](https://supabase.com/docs/guides/auth/oauth-server/getting-started)), but that affects every token the project issues, so this design does not depend on it.

## Design

### Shape

```
claude.ai ──OAuth (PKCE)──> Supabase Auth (issuer, /auth/v1)
    │                          │ consent page: your-domain.com/oauth/consent
    │                          └ signs access token (ES256/RS256, JWKS)
    │
    └─HTTPS, Authorization: Bearer <access token>─> Fly: finance-mcp /mcp
                                                       │ verify (JWKS, iss, aud, exp, client_id, sub)
                                                       │ owner → caller "claude"
                                                       └─ finance API with its own RO/RW keys
```

### Choices

| Question                        | Choice                                                                                                                                                                                                                 | Why                                                                                                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authorization server            | Supabase Auth (beta OAuth 2.1 server)                                                                                                                                                                                  | Same identity as the web app (spec section 6). No second login system, and nothing for the gateway to store.                                                                                                                   |
| Claude's client identity        | **Use your own OAuth client**: one public client registered by hand in Supabase, redirect `https://claude.ai/api/mcp/auth_callback`                                                                                    | Supabase does not advertise CIMD. DCR would let anyone register, and every connect would add a new `client_id`, which defeats the client allowlist below. A fixed client ID is what makes up for the missing audience binding. |
| Audience                        | `MCP_OAUTH_AUDIENCE=authenticated`, plus `MCP_OAUTH_CLIENT_IDS=<that client>`                                                                                                                                          | Supabase cannot bind `aud` to the gateway. Normal web-session tokens carry no `client_id`, so a stolen browser token is refused here. Startup fails if the audience is not the resource and no client list is set.             |
| Who gets in                     | Only `MCP_OAUTH_OWNER_SUB` (the owner's Supabase user id), mapped to the `claude` caller                                                                                                                               | Single-user app. Anyone else who signs in gets a `403`.                                                                                                                                                                        |
| Status codes                    | `401` + `WWW-Authenticate` for no, bad, expired, wrong-issuer, wrong-audience or wrong-client tokens. `403` for a valid token whose subject is not the owner. `503` + `Retry-After` when the key set cannot be fetched | A `401` makes Claude sign in again. Signing in again does not help a stranger. A JWKS outage is not the caller's fault and should not wipe its tokens.                                                                         |
| Algorithms                      | RS256 and ES256 only                                                                                                                                                                                                   | A JWKS cannot carry an HS256 secret. `none` is never accepted.                                                                                                                                                                 |
| Clock drift                     | 30 seconds                                                                                                                                                                                                             | Supabase tokens last an hour, and Claude refreshes early.                                                                                                                                                                      |
| Scopes                          | None advertised by default (`MCP_OAUTH_SCOPES` empty)                                                                                                                                                                  | Supabase has no custom scopes, so access rests on the caller's tool policy (`CALLER_POLICY`). Leaving `scope` out lets Supabase apply its default (`email`).                                                                   |
| Static bearer tokens            | Kept, and checked first                                                                                                                                                                                                | The reader and the snapshot writer keep their tokens (spec section 6). Claude Code keeps `MCP_TOKEN_CLAUDE` as a header, because Supabase's exact-match redirects cannot accept Claude Code's random-port loopback redirect.   |
| Token passthrough               | Never                                                                                                                                                                                                                  | The gateway calls the finance API with `FINANCE_API_KEY_RO/RW`. The access token is not logged, stored or forwarded (tested).                                                                                                  |
| Metadata paths                  | `/.well-known/oauth-protected-resource/mcp` (the one the `401` points to) and `/.well-known/oauth-protected-resource`                                                                                                  | Covers the pointer and both fallbacks Claude probes.                                                                                                                                                                           |
| URLs in metadata and challenges | Built from `MCP_PUBLIC_URL`, never from request headers                                                                                                                                                                | Fly terminates TLS. Trusting `Host` or `X-Forwarded-*` would let a request rewrite the metadata.                                                                                                                               |
| Hosting                         | Fly, one machine (`yyz`), `HOST=::`, internal port 8787, health check `GET /health`                                                                                                                                    | Spec section 3. Rate limits live in memory, so one machine.                                                                                                                                                                    |

### Configuration

OAuth mode is on when `MCP_OAUTH_ISSUER` is set. Setting any other `MCP_OAUTH_*` variable without it fails at startup.

| Name                   | Needed                   | Value for Supabase                                                                      |
| ---------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
| `MCP_OAUTH_ISSUER`     | turns OAuth on           | `https://<ref>.supabase.co/auth/v1`                                                     |
| `MCP_PUBLIC_URL`       | yes, in OAuth mode       | The exact URL entered in claude.ai, for example `https://your-finance-mcp.fly.dev/mcp`  |
| `MCP_OAUTH_OWNER_SUB`  | yes, in OAuth mode       | The owner's Supabase user id (`auth.users.id`)                                          |
| `MCP_OAUTH_AUDIENCE`   | no (default: public URL) | `authenticated`                                                                         |
| `MCP_OAUTH_CLIENT_IDS` | when audience ≠ URL      | The client ID of the OAuth app registered for Claude (comma-separated if more than one) |
| `MCP_OAUTH_JWKS_URL`   | no                       | Defaults to `<issuer>/.well-known/jwks.json`, which is Supabase's                       |
| `MCP_OAUTH_SCOPES`     | no                       | Leave empty                                                                             |

With no static `MCP_TOKEN_*` set, the gateway runs on OAuth alone. `FINANCE_API_KEY_RW` is still required, because the owner maps to `claude`, which has write tools.

### Other authorization servers

If the Supabase beta turns out not to work (for example, its discovery document lacks `code_challenge_methods_supported`, or consent breaks), the gateway's validator is generic. Point `MCP_OAUTH_ISSUER` at any issuer that publishes a JWKS and supports PKCE, and preferably also RFC 8707 and CIMD, such as Auth0, WorkOS AuthKit, Stytch or Keycloak. Then set `MCP_OAUTH_AUDIENCE` to the resource URL, or leave it unset, and drop `MCP_OAUTH_CLIENT_IDS` if the server binds `aud` to the resource. The cost is a second login for the owner, separate from the app's Supabase account. A fallback that needs no authorization server at all is the `static_headers` beta ("Request headers" with `Authorization: Bearer <MCP_TOKEN_CLAUDE>`). The gateway already accepts that, but the beta covers only some organizations, so it cannot be the plan.

### Consent page (built)

The consent page is built at `/oauth/consent` (`app/oauth/consent/`). It is the Supabase authorization path, and it is only live once the app is deployed.

- **Signed out.** The middleware sends the visitor to `/sign-in?reason=auth-required&redirectTo=/oauth/consent?authorization_id=…`. After sign-in they land back on the same request. The page makes the same redirect itself if the middleware is skipped.
- **Signed in.** The server calls `supabase.auth.oauth.getAuthorizationDetails`. It refuses the request if the details belong to another user. Otherwise it shows the client name as plain text, the host of the registered redirect URI (`claude.ai`), the requested scopes, and the account that is signed in. If Supabase answers with a `redirect_url` because consent was already given, the page goes there straight away.
- **Approve and Deny** are server actions. Each one loads the request again, then calls `approveAuthorization` or `denyAuthorization` with `skipBrowserRedirect`. It redirects only to the `redirect_url` Supabase returned, and only if that URL is `https` (or `http` on loopback), carries no credentials, and has the same origin and path as the client's registered redirect URI.
- **Refused with a message:** a missing, repeated or malformed `authorization_id`, which must match `[A-Za-z0-9_-]{8,128}` because supabase-js puts it in a request path unencoded. Also refused: an expired or used request, another user's request, and a redirect that fails the check. Nothing from the client is rendered as HTML, linked, or loaded (no `logo_uri`).
- **Headers** on `/oauth/*`: `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Cache-Control: no-store`, `Referrer-Policy: same-origin` (set in `proxy.ts`, except the Content-Security-Policy, which `next.config.ts` sends for every page; `no-referrer` would make the browser send `Origin: null` on the Approve/Deny server action, which Next's CSRF check rejects).
- **Tests:** `tests/unit/oauth-consent.spec.ts` covers id parsing, the sign-in return path, the redirect check, scopes and the display name. The signed-in screen and the Supabase calls are untested until the OAuth server is on, since they need it running.

### Checks the owner runs once Supabase is configured

```bash
# Discovery must list S256 PKCE and the token and authorization endpoints
curl -s https://<ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1 | jq '{issuer, authorization_endpoint, token_endpoint, code_challenge_methods_supported, registration_endpoint}'
# The key set must hold an ES256 or RS256 key (not empty)
curl -s https://<ref>.supabase.co/auth/v1/.well-known/jwks.json | jq '.keys[] | {kid, alg, kty}'
```

If `issuer` is not exactly `https://<ref>.supabase.co/auth/v1`, set `MCP_OAUTH_ISSUER` to whatever it says.
