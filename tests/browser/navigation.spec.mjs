import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const shell = { contentType: "text/html", body: '<div id="root"></div>' };
const issuer = "https://acme.id.namoid.in";
const account = issuer + "/account?client_id=acme";
const waitlist = issuer + "/waitlist?client_id=acme";
const pages = { account, waitlist, sign_up: issuer + "/sign-up?client_id=acme" };

let bundle;
test.beforeAll(async () => {
  const result = await build({
    entryPoints: ["packages/react/tests/navigation.jsx"],
    bundle: true,
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  bundle = result.outputFiles[0].text;
});

async function render(page, settings = {}, search = "") {
  await page.route("https://api.namoid.in/v1/auth/config**", route => route.fulfill({
    json: {
      client_id: "acme", issuer, access_mode: "open", waitlist_enabled: false,
      hosted_auth_pages: pages, ...settings,
    },
  }));
  await page.route(issuer + "/**", route => {
    if (new URL(route.request().url()).pathname === "/.well-known/openid-configuration") {
      return route.fulfill({ json: {
        issuer, authorization_endpoint: issuer + "/oauth/authorize",
        token_endpoint: issuer + "/token", userinfo_endpoint: issuer + "/userinfo",
        jwks_uri: issuer + "/keys", end_session_endpoint: issuer + "/logout",
        code_challenge_methods_supported: ["S256"],
      } });
    }
    return route.fulfill({ contentType: "text/html", body: "<title>Hosted page</title>" });
  });
  await page.route("**/navigation*", route => route.fulfill(shell));
  await page.route("**/callback*", route => route.fulfill(shell));
  await page.goto("/navigation" + search);
  await page.addScriptTag({ content: bundle });
  await expect(page.locator("nav")).toHaveAttribute("data-ready", "true");
}

for (const label of ["Log in", "Sign up"]) {
  test(`${label} creates a redirect transaction for the registered callback`, async ({ page }) => {
    await render(page);
    const origin = new URL(page.url()).origin;
    await expect(page.getByText("Continue with NamoID")).toHaveCount(0);
    await page.getByRole("button", { name: label }).click();
    await page.waitForURL(issuer + "/oauth/authorize**");
    const params = new URL(page.url()).searchParams;
    expect(params.get("screen_hint")).toBe(label === "Sign up" ? "signup" : null);
    expect(params.get("redirect_uri")).toBe(origin + "/callback");
    expect(params.get("code_challenge_method")).toBe("S256");
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = { ...await exportJWK(publicKey), kid: "acme-key" };
    const idToken = await new SignJWT({ nonce: params.get("nonce") })
      .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
      .setIssuer(issuer).setAudience("acme").setSubject("user-1")
      .setIssuedAt().setExpirationTime("5m").sign(privateKey);

    await page.route(issuer + "/keys", route => route.fulfill({ json: { keys: [jwk] } }));
    await page.route(issuer + "/token", async route => {
      const body = new URLSearchParams(route.request().postData());
      expect(body.get("redirect_uri")).toBe(origin + "/callback");
      expect(body.get("code")).toBe("browser-code");
      const challenge = createHash("sha256").update(body.get("code_verifier")).digest("base64url");
      expect(challenge).toBe(params.get("code_challenge"));
      await route.fulfill({ json: {
        token_type: "Bearer", access_token: "sample-access", id_token: idToken,
      } });
    });
    await page.route(issuer + "/userinfo", route =>
      route.fulfill({ json: { sub: "user-1", name: "Asha" } }));

    const callback = new URL(params.get("redirect_uri"));
    callback.searchParams.set("code", "browser-code");
    callback.searchParams.set("state", params.get("state"));
    callback.searchParams.set("iss", issuer);
    await page.goto(callback.href);
    await page.addScriptTag({ content: bundle });
    await expect(page.getByText("Welcome Asha")).toBeVisible();
    await page.reload();
    await page.addScriptTag({ content: bundle });
    await expect(page.getByText("Try again missing_oidc_transaction")).toBeVisible();
  });
}

test("rejected signup callbacks consume the attempt without exchanging a code", async ({ page }) => {
  let exchanges = 0;
  page.on("request", request => {
    if (request.url() === issuer + "/token") exchanges++;
  });
  for (const [reason, params] of [
    ["access_denied", { error: "access_denied" }],
    ["invalid_oidc_state", { state: "different" }],
    ["issuer_mismatch", { iss: "https://other.example" }],
    ["invalid_oidc_callback", { code: "duplicate" }],
    ["invalid_oidc_callback", { path: "/callback-other" }],
    ["expired_oidc_transaction", { expired: true }],
  ]) {
    await render(page);
    const origin = new URL(page.url()).origin;
    await page.getByText("Sign up").click();
    await page.waitForURL(issuer + "/oauth/authorize**");
    const state = new URL(page.url()).searchParams.get("state");
    const target = new URL(params.path || "/callback", origin);
    target.searchParams.set("state", params.state || state);
    target.searchParams.set("iss", params.iss || issuer);
    if (params.error) target.searchParams.set("error", params.error);
    else target.searchParams.set("code", "sample-code");
    if (params.code) target.searchParams.append("code", params.code);
    await page.goto(target.href);
    if (params.expired) await page.clock.setFixedTime(new Date(Date.now() + 11 * 60_000));
    await page.addScriptTag({ content: bundle });
    await expect(page.getByText("Try again " + reason)).toBeVisible();
    await page.reload();
    await page.addScriptTag({ content: bundle });
    await expect(page.getByText("Try again missing_oidc_transaction")).toBeVisible();
  }
  expect(exchanges).toBe(0);
});

test("legacy login keeps its progress label and can retry a failed discovery", async ({ page }) => {
  await render(page, {}, "?legacy");
  const discovery = issuer + "/.well-known/openid-configuration";
  const request = page.waitForRequest(discovery);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route(discovery, async route => {
    await pending;
    await route.fulfill({ status: 503 });
  }, { times: 1 });
  await page.getByText("Sign in", { exact: true }).click();
  await request;
  try {
    await expect(page.getByText("Opening sign-in…")).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByText("Sign in", { exact: true }).click();
  await page.waitForURL(issuer + "/oauth/authorize**");
});

test("restricts public registration and hides unavailable or untrusted pages", async ({ page }) => {
  for (const settings of [
    { access_mode: "closed" }, { access_mode: "invite_only" }, { access_mode: "unknown" },
    { hosted_auth_pages: {} },
    { waitlist_enabled: true, hosted_auth_pages: { waitlist: "https://other.example/" } },
    { waitlist_enabled: true, hosted_auth_pages: { account: "javascript:void(0)" } },
  ]) {
    await render(page, settings);
    await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
    await expect(page.getByText(/Sign up|Join waitlist/)).toHaveCount(0);
    if (settings.hosted_auth_pages) await expect(page.getByText("Manage account")).toHaveCount(0);
  }
});

test("domain allowlist retains the app's custom signup label", async ({ page }) => {
  await render(page, { access_mode: "domain_allowlist" }, "?custom");
  await expect(page.getByText("Create account")).toBeVisible();
});

test("waitlist uses the advertised link and replaces the signup label", async ({ page }) => {
  await render(page, { waitlist_enabled: true }, "?custom");
  await expect(page.getByText("Create account")).toHaveCount(0);
  await page.getByText("Join waitlist").click();
  await expect(page).toHaveURL(waitlist);
});

test("Manage account opens the configured account page", async ({ page }) => {
  await render(page);
  await page.getByText("Manage account").click();
  await expect(page).toHaveURL(account);
});

test("explicit local logout works without a token and failed cleanup stops navigation", async ({ page }) => {
  await render(page, {}, "?local");
  await page.getByText("Log out").click();
  await expect(page).toHaveTitle("Local session cleared");
  await render(page, {}, "?fail");
  await page.getByText("Log out").click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/navigation");
});

test("hosted logout uses discovery and the registered return URL", async ({ page }) => {
  await render(page);
  const origin = new URL(page.url()).origin;
  await page.getByText("Log out").click();
  await page.waitForURL(issuer + "/logout**");
  const params = new URL(page.url()).searchParams;
  expect(params.get("id_token_hint")).toBe("sample-id-token");
  expect(params.get("post_logout_redirect_uri")).toBe(origin + "/");
});
