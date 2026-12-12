import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('base64url');
const random = () => randomBytes(32).toString('base64url');
export const canonicalUri = value => { const url = new URL(value); url.search = ''; url.hash = ''; return url.toString(); };
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Validate JWT signature/issuer/audience first with the existing server SDK. */
export async function verifyDpopRequest({ authorization, proof, method, url, claims, consumeProof, now = Date.now() }) {
  const keyId = claims?.cnf?.jkt;
  if (!keyId) {
    if (!authorization?.startsWith('Bearer ')) throw new Error('invalid_token_type');
    return;
  }
  if (!authorization?.startsWith('DPoP ') || typeof proof !== 'string' || proof.length > 8192) throw new Error('invalid_dpop_proof');
  const parts = proof.split('.');
  if (parts.length !== 3) throw new Error('invalid_dpop_proof');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url'));
  const jwk = header.jwk;
  if (header.typ !== 'dpop+jwt' || header.alg !== 'ES256' || jwk?.kty !== 'EC' || jwk.crv !== 'P-256' || jwk.d) throw new Error('invalid_dpop_proof');
  const thumbprint = hash(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
  if (!equal(thumbprint, keyId) || !verify('sha256', Buffer.from(parts.slice(0, 2).join('.')), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'))) throw new Error('invalid_dpop_proof');
  if (payload.htm !== method.toUpperCase() || payload.htu !== canonicalUri(url) || !Number.isFinite(payload.iat) || now / 1000 - payload.iat > 60 || payload.iat - now / 1000 > 5 || typeof payload.jti !== 'string' || payload.jti.length < 16 || payload.jti.length > 200 || !equal(payload.ath, hash(authorization.slice(5)))) throw new Error('invalid_dpop_proof');
  // Must be an atomic, shared NX+TTL store across API workers; never a per-process cache.
  if (!await consumeProof(hash(`${thumbprint}:${payload.jti}`), 120)) throw new Error('dpop_replay');
}

/** Store transaction server-side; cookie contains only the random correlation handle. */
export function createNativeWebClient({ issuer, clientId, clientSecret, callbackUrl, store, fetcher = fetch }) {
  const base = new URL(issuer);
  if (base.protocol !== 'https:' || base.pathname !== '/') throw new Error('invalid_issuer');
  async function begin({ scopes = ['openid', 'profile', 'phone', 'offline_access'], returnTo = '/', resource } = {}) {
    if (!returnTo.startsWith('/') || returnTo.startsWith('//') || returnTo.includes('\\')) throw new Error('invalid_return_path');
    const transaction = { state: random(), nonce: random(), verifier: random(), returnTo, createdAt: Date.now() };
    const form = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: callbackUrl, scope: scopes.join(' '), state: transaction.state, nonce: transaction.nonce, code_challenge: hash(transaction.verifier), code_challenge_method: 'S256' });
    if (resource) form.set('resource', resource);
    const response = await fetcher(new URL('/v1/oauth/par', base), { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'error' });
    if (!response.ok) throw new Error('par_failed');
    const pushed = await response.json();
    const handle = random();
    const csrf = random();
    await store.put(handle, { ...transaction, csrf, requestUri: pushed.request_uri }, 300);
    return { handle, csrf, requestUri: pushed.request_uri, cookie: `__Host-namoid-native=${handle}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=300` };
  }
  async function continueAuthorization({ handle, csrf }) {
    const item = await store.get(handle);
    if (!item || !equal(item.csrf, csrf) || Date.now() - item.createdAt > 300000) throw new Error('invalid_transaction');
    const url = new URL('/oauth/authorize', base);
    url.search = new URLSearchParams({ client_id: clientId, request_uri: item.requestUri }).toString();
    return url.toString();
  }
  async function finish({ handle, code, state, responseIssuer, exchangeAndValidate, currentSubject, currentIssuer }) {
    // Atomically consume: a callback can never complete twice.
    const pending = await store.get(handle);
    if (!pending || !equal(pending.state, state) || responseIssuer !== issuer || Date.now() - pending.createdAt > 300000) throw new Error('invalid_callback');
    const item = await store.take(handle);
    if (!item || !equal(item.state, state)) throw new Error('invalid_callback');
    const identity = await exchangeAndValidate({ code, verifier: item.verifier, nonce: item.nonce, callbackUrl });
    if (!identity?.sub || identity.iss !== issuer) throw new Error('invalid_identity');
    if (currentSubject && (currentSubject !== identity.sub || currentIssuer !== issuer)) {
      const confirmation = random();
      await store.put(confirmation, { identity, returnTo: item.returnTo, confirmation: true, ownerHandle: handle, csrf: item.csrf }, 60);
      // Do not replace/revoke the existing application session until a CSRF-protected confirmation.
      return { requiresAccountSwitch: true, confirmation, csrf: item.csrf };
    }
    return { identity, returnTo: item.returnTo };
  }
  async function confirmAccountSwitch({ confirmation, handle, csrf }) {
    const pending = await store.get(confirmation);
    if (!pending?.confirmation || !equal(pending.ownerHandle, handle) || !equal(pending.csrf, csrf)) throw new Error('invalid_confirmation');
    const item = await store.take(confirmation);
    if (!item?.confirmation) throw new Error('invalid_confirmation');
    return { identity: item.identity, returnTo: item.returnTo };
  }
  async function cancelAccountSwitch({ confirmation, handle, csrf, revokeGrant }) {
    const pending = await store.get(confirmation);
    if (!pending?.confirmation || !equal(pending.ownerHandle, handle) || !equal(pending.csrf, csrf)) throw new Error('invalid_confirmation');
    const item = await store.take(confirmation);
    if (!item) throw new Error('invalid_confirmation');
    await revokeGrant(item.identity);
  }
  return { begin, continueAuthorization, finish, confirmAccountSwitch, cancelAccountSwitch };
}

/** Complete API authentication: compose the existing JWT verifier with request-proof validation. */
export async function authenticateDpopRequest({ verifyAccessToken, issuer, audience, ...request }) {
  if (typeof verifyAccessToken !== 'function' || !issuer || !audience) throw new Error('jwt_verifier_configuration_required');
  const match = /^(Bearer|DPoP) ([^\s]+)$/.exec(request.authorization || '');
  if (!match) throw new Error('invalid_token_type');
  const claims = await verifyAccessToken(match[2], { issuer, audience });
  const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
  const now = Date.now() / 1000;
  if (claims?.iss !== issuer || !audiences.includes(audience) || claims.token_use !== 'access' || !Number.isFinite(claims.exp) || claims.exp <= now || (claims.nbf !== undefined && claims.nbf > now + 5)) throw new Error('invalid_token');
  await verifyDpopRequest({ ...request, claims });
  return claims;
}
