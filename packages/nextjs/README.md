# @namoidhq/nextjs

Next.js route-handler SDK for **NamoID Hosted Auth**.

It hides the OpenID Connect plumbing your app should not hand-roll:

- issuer discovery and exact authorization endpoints
- Authorization Code with PKCE S256, state, and nonce
- HttpOnly, SameSite transaction cookies
- confidential code and refresh-token exchange
- authorization-response issuer and signed ID-token validation
- online UserInfo/session validation
- RFC 7009 grant revocation and RP-initiated logout

```bash
npm i @namoidhq/nextjs @namoidhq/js
```

## Configure once

```ts
import { createNamoIDNextClient } from "@namoidhq/nextjs";

export const namoid = createNamoIDNextClient({
  clientId: process.env.NAMOID_CLIENT_ID!,
  clientSecret: process.env.NAMOID_CLIENT_SECRET!,
  appBaseUrl: process.env.NEXT_PUBLIC_APP_URL!,
  callbackPath: "/api/auth/callback/namoid",
  postLoginRedirectPath: "/dashboard",
  postLogoutRedirectPath: "/login",
});
```

The callback URL must exactly match the URL registered in the NamoID Console.

## Log in and Sign up

Render Acme's own actions. Show signup when the
[registration policy](https://docs.namoid.in/guides/login-and-signup) permits it.
Use ordinary links to avoid triggering authorization through prefetch.

```tsx
<nav>
  <a href="/api/auth/login">Log in</a>
  <a href="/api/auth/signup">Sign up</a>
</nav>
```

```ts
// app/api/auth/login/route.ts
import { namoid } from "@/lib/namoid";

export const dynamic = "force-dynamic";
export const GET = () => namoid.login();
```

```ts
// app/api/auth/signup/route.ts
import { namoid } from "@/lib/namoid";

export const dynamic = "force-dynamic";
export const GET = () => namoid.signup();
```

This workspace adds `signup()`. On Next.js SDK 4.0.1, use
`namoid.login({ extraParams: { screen_hint: "signup" } })`. Both methods accept
the same options, including `returnTo` for a relative destination. The issuer
can combine the screens or restrict registration. Use the same callback for both.

## Callback route

```ts
import { namoid } from "@/lib/namoid";

export const GET = (request: Request) =>
  namoid.callback(request, {
    async onSuccess({ tokens, identity }) {
      // Create your own opaque, HttpOnly application session here.
      // Keep tokens server-side; do not place them in browser storage.
      return new Response(null, {
        status: 302,
        headers: { location: "/dashboard" },
      });
    },
  });
```

NamoID requests the identity scopes `openid profile email` internally and adds
`offline_access` for this confidential server-side flow. Customers do not
configure scopes for ordinary sign-in. A refresh token is returned only when
the issuer grants `offline_access`; store it only in a protected server-side
session.

## Refresh and logout

```ts
// When renewing the session, persist the rotated response atomically.
const rotated = await namoid.refresh(serverSession.refreshToken);
```

When logging out, invalidate the application session and use its last saved
tokens to request revocation and hosted logout.

```ts
return namoid.logout({
  refreshToken: serverSession.refreshToken,
  idTokenHint: serverSession.idToken,
});
```

Revocation ends the application grant. Supplying the retained ID-token hint additionally clears the NamoID browser SSO session and permits the registered post-logout redirect.

Docs: <https://docs.namoid.in> · Contact: hello@namoid.in

## License

MIT © PolyMindsLabs Pvt. Ltd.
