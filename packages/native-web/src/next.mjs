import { NamoIDError } from '@namoidhq/js';
const failure = code => new NamoIDError(code, { code });
import { randomBytes } from 'node:crypto';
import { createNativeWebClient } from './index.mjs';

const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const cookie = request => (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith('__Host-namoid-native='))?.slice('__Host-namoid-native='.length);
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

/** App Router route handlers. All persistence, validation and session mutation run on the server. */
export function createNextNativeWebHandlers({ origin, bridgeScriptUrl = '/namoid/twa-bridge.mjs', readSession, exchangeAndValidate, establishSession, revokeGrant, ...options }) {
  const client = createNativeWebClient(options);
  function sameOrigin(request) {
    if (request.headers.get('origin') !== origin) throw failure('invalid_origin');
  }
  async function bootstrapGET(request) {
    const launchId = new URL(request.url).searchParams.get('launchId');
    if (!launchId || !/^[A-Za-z0-9_-]{43}$/.test(launchId)) return new Response('Invalid launch', { status: 400, headers });
    if (new URL(bridgeScriptUrl, origin).origin !== origin) throw failure('invalid_bridge_script');
    const tx = await client.begin();
    const nonce = randomBytes(24).toString('base64');
    const html = `<!doctype html><meta charset="utf-8"><title>Completing sign in</title><p>Completing sign in…</p><script type="module" nonce="${nonce}">import {attachNativeBridge} from ${json(bridgeScriptUrl)};attachNativeBridge(${json({ nativeOrigin: origin, expectedLaunchId: launchId, requestUri: tx.requestUri, csrf: tx.csrf, continueUrl: '/namoid/native/continue' })});</script>`;
    return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': tx.cookie, 'Content-Security-Policy': `default-src 'none'; script-src 'self' 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'` } });
  }
  async function continuePOST(request) {
    sameOrigin(request);
    const { csrf } = await request.json();
    return Response.json({ authorizationUrl: await client.continueAuthorization({ handle: cookie(request), csrf }) }, { headers });
  }
  async function callbackGET(request) {
    const params = new URL(request.url).searchParams;
    const existing = await readSession(request);
    const result = await client.finish({ handle: cookie(request), code: params.get('code'), state: params.get('state'), responseIssuer: params.get('iss'), currentSubject: existing?.sub, currentIssuer: existing?.iss, exchangeAndValidate });
    if (result.requiresAccountSwitch) {
      // Render your account-switch UI. Keep the existing session; POST explicit
      // confirmation with the bootstrap CSRF value and the same HttpOnly cookie.
      return Response.json(result, { headers });
    }
    const response = await establishSession(result.identity, result.returnTo, request);
    if (existing) await revokeGrant(existing);
    return response;
  }
  async function confirmPOST(request) {
    sameOrigin(request);
    const { csrf, confirmation } = await request.json();
    const existing = await readSession(request);
    const result = await client.confirmAccountSwitch({ confirmation, csrf, handle: cookie(request) });
    const response = await establishSession(result.identity, result.returnTo, request);
    if (existing) await revokeGrant(existing);
    return response;
  }
  async function cancelPOST(request) {
    sameOrigin(request);
    const { csrf, confirmation } = await request.json();
    await client.cancelAccountSwitch({ confirmation, csrf, handle: cookie(request), revokeGrant });
    return new Response(null, { status: 204, headers });
  }
  return { bootstrapGET, continuePOST, callbackGET, confirmPOST, cancelPOST };
}

/** Pilot BFF: call before serving each authenticated request. Cache-free by design. */
export async function validateWebSession({ issuer, accessToken, expectedSubject, fetcher = fetch }) {
  const response = await fetcher(new URL('/v1/oauth/userinfo', issuer), { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw failure('session_inactive');
  const user = await response.json();
  if (user.sub !== expectedSubject) throw failure('session_subject_changed');
  return user;
}
