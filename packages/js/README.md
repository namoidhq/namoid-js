# @namoidhq/js

Core JavaScript SDK for **NamoID Hosted Auth** using OpenID Connect Authorization Code with PKCE.

```bash
npm i @namoidhq/js
```

## Add Log in and Sign up

Use these actions in Acme's navigation. This workspace adds `hostedAuth.signup`.
On JS 3.2.0 use `hostedAuth.start({ redirectUri, extraParams: { screen_hint: "signup" } })`
for the same request. [Registration policy](https://docs.namoid.in/guides/login-and-signup)
determines which actions to show. The issuer always decides who may register.

```ts
import { createNamoIDClient } from "@namoidhq/js";

const namoid = createNamoIDClient({ clientId: "YOUR_TEST_CLIENT_ID" });
const redirectUri = "https://app.example.com/auth/callback";

export async function begin(action: "login" | "signup") {
  const started = action === "signup"
    ? await namoid.hostedAuth.signup({ redirectUri })
    : await namoid.hostedAuth.start({ redirectUri });
  sessionStorage.setItem("acme.auth.pending", JSON.stringify(started.transaction));
  window.location.assign(started.authorizationUrl);
}
```

Call `begin("login")` or `begin("signup")` on the corresponding click. Handle
a failed start by offering a retry. Each call creates fresh state, nonce and an
S256 PKCE verifier. The signup shortcut sets `screen_hint=signup`, overriding
a conflicting hint in `extraParams`. The user may still see a combined screen.

## Complete a public-client callback

Follow the [complete browser example](https://docs.namoid.in/quickstarts/javascript).
Use the same transaction key on both sides. Consume the pending transaction
once, validate state, age and issuer, reject errors, exchange the code with its
original verifier, check the signed ID token and nonce, and match the UserInfo
subject. Start an application session only after validation. Decide onboarding
from your user records, never from the action that started the flow.

Keep tokens in memory in public browser clients. Use a confidential backend
such as [Next.js](../nextjs) for durable sessions and refresh tokens.

## Hosted sign-in in a popup

Popup delivery uses the same OIDC Authorization Code + PKCE flow. Register a
same-origin callback such as `https://your-app.com/auth/namoid/popup` and render
this minimal bridge on that route:

```ts
import { relayHostedAuthPopupCallback } from "@namoidhq/js";

relayHostedAuthPopupCallback();
```

Then open Hosted Auth from a direct user click:

```ts
const result = await namoid.hostedAuth.popup({
  redirectUri: `${window.location.origin}/auth/namoid/popup`,
  // Optional: identityProvider: "google",
  // Optional: authenticationMethod: "passkey", "password", "email_otp",
  // "magic_link", or "phone_otp",
});

const tokens = await namoid.hostedAuth.exchangeCode({
  code: result.code,
  redirectUri: result.transaction.redirectUri,
  codeVerifier: result.transaction.codeVerifier,
});
```

The SDK binds the callback to a random, same-origin per-popup channel and
validates callback origin, state, and issuer. It also verifies the exact popup
handle when the browser preserves `window.opener`. The bridge relays only the
code, state, issuer, or a bounded OAuth error—never tokens or profile data. If
a browser blocks the popup, catch `popup_blocked` and offer a fresh normal
full-page redirect.

`identityProvider` selects a configured social provider. `authenticationMethod`
selects a configured hosted passkey, password, email-code, magic-link, or
phone-code ceremony. All remain ordinary OIDC Authorization Code + PKCE
requests; provider credentials, passwords, OTPs, and WebAuthn challenges never
move into the relying-party DOM.

`namoid.auth.getConfig()` includes `sign_in_choices`, which tells UI adapters
whether each configured choice uses a `native_challenge` or a
`browser_redirect`. Consume this field instead of inferring delivery from a
method name. The older method and provider lists remain available for
compatibility with earlier NamoID deployments.

## Custom SPA UI with native email OTP (Test preview)

Native email OTP is a guarded Test-only preview for trusted first-party SPA
applications provisioned for the preview. It is not a general Console setting.
Read `turnstile_site_key` and `native_auth_turnstile_actions` from
`namoid.auth.getConfig()` and obtain a fresh Turnstile token for each protected
step.

```ts
const started = await namoid.nativeAuth.start({
  redirectUri: `${window.location.origin}/auth/callback`,
  turnstileToken: startTurnstileToken,
});

await namoid.nativeAuth.requestEmailOtp({
  flowToken: started.flowToken,
  email,
  turnstileToken: otpTurnstileToken,
});

const authorization = await namoid.nativeAuth.verifyEmailOtp({
  flowToken: started.flowToken,
  email,
  code,
  transaction: started.transaction,
});

const tokens = await namoid.hostedAuth.exchangeCode({
  code: authorization.code,
  redirectUri: started.transaction.redirectUri,
  codeVerifier: started.transaction.codeVerifier,
});
```

Social login, passkeys, MFA, waitlists, custom registration fields, and mobile
native clients continue through Hosted Auth. Do not store bearer or refresh
tokens in browser storage.

Docs: <https://docs.namoid.in> · Contact: hello@namoid.in

## License

MIT © PolyMindsLabs Pvt. Ltd.
