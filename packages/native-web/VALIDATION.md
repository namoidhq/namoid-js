# Local migration validation

Validated 2026-12-12. This private development package is not published to npm and
does not establish native/TWA production or device qualification.

| Check | Result |
|---|---|
| Workspace build and unit suite | 37 passed, including migrated helper regressions |
| Workspace type checks | All packages pass; new API declaration fixture includes mandatory JWT-verifier coverage |
| Hosted Auth browsers | 27 Chromium/Firefox/WebKit cases passed on an isolated local port |
| Package archive | Private preview tarball packs dist/types/README/license; no tests or node_modules |
| Independent packaged consumer | Local core and native-web tarballs installed; root, Next.js and browser exports resolve |
| Browser boundary | Server entry is denied with browser conditions; standalone bridge remains importable |
| CI workflow | actionlint passes; tests included in existing read-only CI |

Proof coverage includes signature/key/method/hash binding, replay, mandatory JWT
verification, malformed JWK/confirmation rejection and no Bearer downgrade. BFF
coverage retains transaction-bound PKCE, state/issuer checks and browser-bound
account-switch confirmation. Additional tests cover Unicode CSRF input, message
origin/launch correlation and duplicate readiness signals. The JS/Next.js package
must be wired to the customer's existing JWT/session services and atomic stores.

Source history: `78fc41a4790f85c1e2b833ede4c0b45e42cbdb7d`, extracted from
`PolyMindsLabs/idp/sdks/web` at `ceefff29`. No credentials or backend tree were
imported. Integration/version/release changes now belong to this SDK repository.
