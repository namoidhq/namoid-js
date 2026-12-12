# Native-to-web BFF helpers (unreleased development package)

This private workspace package lives in `namoid-js/packages/native-web`; it is not
published to npm or included in the existing stable-package publisher. Node 20+.
Use the workspace or a locally packed tarball for integration assessment only.
Native/TWA production qualification remains pending.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @namoidhq/native-web typecheck
pnpm --filter @namoidhq/native-web test
pnpm --dir packages/native-web pack
```

The root and `/next` exports are Node/server-only; browser bundlers are denied those
exports. Only `/twa-bridge` is browser code. Next.js handlers require Node runtime.
Errors use the existing core SDK's `NamoIDError` with stable machine-readable codes.
Supply your existing API access-JWT verifier to `authenticateDpopRequest`; an ID-token
verifier alone is not API authentication. Use `@namoidhq/js` OIDC exchange and
`@namoidhq/js/server` ID-token validation inside your BFF `exchangeAndValidate`
callback, retaining its exact issuer, client audience and transaction nonce checks.

 `createNativeWebClient` owns web state, nonce and
PKCE, authenticates PAR with the confidential client, and stores the transaction on
the server. Its `store` requires atomic `take` plus `get`/`put` with TTL; use protected
shared storage, not a process-local Map in production. Never put verifier/tokens in URLs.

`createNextNativeWebHandlers` in `./next` supplies standard Request/Response handlers
for Next.js App Router. Mount bootstrap at `/namoid/native/bootstrap`, continue at
`/namoid/native/continue`, plus your registered callback, confirm and cancel endpoints.
Serve `twa-bridge.mjs` as `/namoid/twa-bridge.mjs` on the same customer origin.

Inject `readSession`, `exchangeAndValidate`, `establishSession` and `revokeGrant` from
existing BFF session services. `exchangeAndValidate` must perform confidential code
exchange and verify ID-token signature/JWKS, issuer, audience, nonce and times, returning
`iss`, `sub` and server-held credentials. Establish the new application session
successfully before revoking its predecessor. Use `(iss, sub)` for comparisons.

The callback returns `requiresAccountSwitch` and a CSRF/confirmation pair for your
explicit confirmation UI. Confirm/cancel must use POST and the same HttpOnly transaction
cookie. Keep the existing application session on failures/cancellation. Schedule cleanup
of expired confirmation records to revoke candidate grants; a store TTL alone does not
revoke OAuth credentials.

`validateWebSession` performs online UserInfo validation for the pilot BFF on every
authenticated request. Ordinary registered API tokens are audience-bound; request a
UserInfo-targeted web grant for this validation pattern.

Use `authenticateDpopRequest` for customer APIs. Supply the existing server SDK's
`verifyAccessToken(token, {issuer, audience})` signature verifier and trusted issuer/API
audience configuration. The wrapper requires JWT verification, checks access-token
claims and then validates the proof before returning claims. Authorize required scopes
from the result. `verifyDpopRequest` is a low-level primitive for already verified
claims: first validate the access JWT's signature,
issuer, audience, expiry and scope; then validate the HTTP authorization/proof using
this helper. `consumeProof(key, ttlSeconds)` must atomically reserve a shared replay
key (`SET ... NX EX` in Redis). Passing unverified claims bypasses authentication.
Offline verification observes revocation at access-token expiry.

Run `pnpm test` or this package's `test` script. No package has been published and real Chrome qualification
remains a release gate.

## Migration provenance

Imported from `PolyMindsLabs/idp/sdks/web` at backend commit `ceefff29`, preserving
SDK-only history `78fc41a4790f85c1e2b833ede4c0b45e42cbdb7d`. Source, declarations and
tests are now owned here. Do not copy implementation files back into the backend.
The backend interaction/PAR endpoints and acceptance tests remain in `idp`.
