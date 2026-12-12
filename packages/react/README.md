# @namoidhq/react

React helpers for **NamoID Hosted Auth** using OpenID Connect Authorization Code with PKCE.

```bash
npm i @namoidhq/react @namoidhq/js
```

## Log in and Sign up

These four buttons are new in this workspace. For React SDK 4.0.0, use the
[published quickstart](https://docs.namoid.in/quickstarts/react).

Set the exact registered callback on the provider or override it on either
entry button. The app owns the session and chooses which controls to render.

```tsx
import {
  NamoIDProvider, SignInButton, SignUpButton, SignOutButton, UserButton,
} from "@namoidhq/react";

export function AcmeHeader({ signedIn, clearSession }: {
  signedIn: boolean;
  clearSession: () => Promise<void>;
}) {
  return (
    <NamoIDProvider clientId="YOUR_TEST_CLIENT_ID"
      redirectUri="https://app.example.com/auth/callback">
      <nav>
        {signedIn ? <>
          <UserButton />
          <SignOutButton onSignOut={clearSession} />
        </> : <>
          <SignInButton />
          <SignUpButton />
        </>}
      </nav>
    </NamoIDProvider>
  );
}
```

- **Log in** starts the standard hosted redirect. **Sign up** requests the
  signup screen for open or domain-restricted registration when enabled.
  Add an eligibility note for domain restrictions.
- **Join waitlist** replaces signup when the instance advertises a waitlist
  and its link. Customize it with `waitlistLabel`. Invite-only, closed, missing
  and unknown policies hide public signup. Provide invitation instructions in
  the app when appropriate. The server enforces eligibility.
- **Manage account** opens the hosted account page when available. It requires
  a hosted session. The button does not determine whether the user is signed in.
- **Log out** awaits `onSignOut` to clear the app session. For hosted logout
  too, supply `idTokenHint` from memory and an exact registered
  `postLogoutRedirectUri`. If local cleanup fails, the button stops before
  navigation. Keep the app signed out if the hosted step fails.

Use children for custom labels, `disabled` to disable an action and `onError`
to handle action failures. Configuration-dependent controls remain hidden while
loading or if configuration is unavailable. Use `useAuthConfig()` to display
configuration errors. Do not put credentials in the UI or log callback URLs.

## One callback for both actions

Run this once in your browser callback route, outside repeated render effects.
Use the same client ID as the provider. The helper consumes the pending
transaction once, even on failure. It checks the ten-minute lifetime, callback
origin and path, state, issuer when supplied or required, signed ID token,
nonce and UserInfo subject.

```ts
import { createNamoIDClient } from "@namoidhq/js";
import { completeHostedAuthRedirect } from "@namoidhq/react";

const client = createNamoIDClient({ clientId: "YOUR_TEST_CLIENT_ID" });
const result = await completeHostedAuthRedirect(client);
// Use result.identity.sub within this issuer to load the Acme account.
```

On failure, stay signed out and offer a fresh attempt. The existing `SignIn`
and `HostedAuthButton` components still work for ordinary login.

## Popup delivery

For a popup presentation, register a same-origin callback bridge as described
by `@namoidhq/js`, then use the popup button. It completes the same OIDC + PKCE
flow and validates the signed identity before calling `onSuccess`.

```tsx
import { HostedAuthPopupButton } from "@namoidhq/react";

<HostedAuthPopupButton
  redirectUri={`${window.location.origin}/auth/namoid/popup`}
  onSuccess={({ identity }) => setUser(identity)}
  onError={() => setNotice("Please try again.")}
>
  Log in
</HostedAuthPopupButton>
```

## Drop-in sign-in and modal

`NamoIDSignIn` provides a branded, popup-first sign-in surface without
collecting credentials in your application DOM. It reads public application
configuration and renders direct buttons for configured social providers and
hosted email-code, magic-link, phone-code, password, and passkey ceremonies.
Credentials, federation, WebAuthn, MFA, consent, and recovery still execute on
Hosted Auth. If the browser blocks the popup, it starts a fresh full-page
redirect by default. The first configured method is the primary action; the
component lists only the remaining methods as alternatives, avoiding a generic
intermediate picker and duplicate choices.

```tsx
import { NamoIDSignIn } from "@namoidhq/react";

<NamoIDSignIn
  redirectUri={`${window.location.origin}/auth/namoid/popup`}
  onComplete={({ identity }) => setUser(identity)}
  appearance={{ accent: "#0d684f", radius: 16 }}
/>
```

For an overlay, control the accessible native-dialog wrapper from your own
button:

```tsx
const [open, setOpen] = useState(false);

<button onClick={() => setOpen(true)}>Log in</button>
<NamoIDSignInModal
  open={open}
  onOpenChange={setOpen}
  redirectUri={`${window.location.origin}/auth/namoid/popup`}
  onComplete={() => setOpen(false)}
/>
```

Use `useNamoIDSignIn()` when you need to provide your own markup. It exposes
`config`, `status`, `error`, `ready`, `signIn()`, and `reset()` while retaining
the same verified popup and redirect-fallback behavior. Custom markup can call
`signIn({ identityProvider: "google" })` or
`signIn({ authenticationMethod: "passkey" })` (also `email_otp`, `magic_link`,
`password`, or `phone_otp`); the server rejects methods that are not configured
for the application environment.

The drop-in consumes the server-resolved `sign_in_choices` contract. Native
challenges stay in the native component; browser-redirect choices open Hosted
Auth with the appropriate authentication-method or identity-provider hint.

## Native email OTP (Test preview)

`useNamoIDNativeEmailOtp()` is the explicit headless API for the guarded
customer-DOM email OTP preview. It is available only when the application
advertises `native`; unsupported environment policy fails closed. The SDK
loads Cloudflare Turnstile from NamoID's public configuration and obtains a
fresh token for every protected action. Customers do not configure site keys,
action names, widget IDs, or token callbacks.

Use the guarded drop-in when you want NamoID to render the email and code
steps. Other configured methods stay visible, but their secure ceremonies open
in Hosted Auth. MFA is not an initial sign-in method; NamoID enforces it there
after the primary factor when environment policy requires it.

```tsx
<NamoIDNativeEmailOtpSignIn
  redirectUri={`${window.location.origin}/auth/namoid/popup`}
  onComplete={({ identity }) => setUser(identity)}
/>
```

For custom markup, use the headless hook:

```tsx
const auth = useNamoIDNativeEmailOtp({
  redirectUri: `${window.location.origin}/auth/namoid/callback`,
  onComplete: ({ identity }) => setUser(identity),
});

await auth.requestCode(email);
await auth.verifyCode(code);
```

The hook keeps the challenge and PKCE transaction in React memory, preserves
account-nondisclosing request behavior, and completes through the standard OIDC
token exchange. Do not persist returned tokens in browser storage. Passkeys,
social federation, and policy-driven MFA continue through the hosted popup.
Applications with a restrictive Content Security Policy must allow
`https://challenges.cloudflare.com` for Turnstile scripts and frames. The
headless hook retains an optional `getTurnstileToken` override for advanced
integrations and deterministic tests; the drop-in requires no Turnstile prop.

The React adapter keeps only short-lived protocol state in `sessionStorage`.
It does not persist bearer or refresh tokens. Prefer a confidential BFF such
as [`@namoidhq/nextjs`](https://www.npmjs.com/package/@namoidhq/nextjs) for
production applications that need durable sessions or refresh tokens.

Docs: <https://docs.namoid.in> · Contact: hello@namoid.in

## License

MIT © PolyMindsLabs Pvt. Ltd.
