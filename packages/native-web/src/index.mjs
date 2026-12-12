import { NamoIDError } from '@namoidhq/js';
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('base64url');
const random = () => randomBytes(32).toString('base64url');
export const canonicalUri = value => { const url = new URL(value); url.search = ''; url.hash = ''; return url.toString(); };
const failure = code => new NamoIDError(code, { code });
const equal = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Validate JWT signature/issuer/audience first with the existing server SDK. */
export async function verifyDpopRequest({ authorization, proof, method, url, claims, consumeProof, now = Date.now() }) {
  const bound = claims?.cnf;
  if (bound === undefined) {
    if (!/^Bearer [^\s]+$/.test(authorization || '')) throw failure('invalid_token_type');
    return;
  }
  if (!bound || typeof bound !== 'object' || Array.isArray(bound) || typeof bound.jkt !== 'string' || !bound.jkt) throw failure('invalid_token');
  if (!/^DPoP [^\s]+$/.test(authorization || '') || typeof proof !== 'string' || proof.length > 8192 || typeof consumeProof !== 'function') throw failure('invalid_dpop_proof');
  let thumbprint, payload;
  try {
    const parts = proof.split('.');
    if (parts.length !== 3) throw failure('invalid_dpop_proof');
    const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url'));
    const jwk = header?.jwk;
    if (header?.typ !== 'dpop+jwt' || header.alg !== 'ES256' || !jwk || Array.isArray(jwk) || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || 'd' in jwk || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') throw failure('invalid_dpop_proof');
    thumbprint = hash(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
    if (!equal(thumbprint, bound.jkt) || !verify('sha256', Buffer.from(parts.slice(0, 2).join('.')), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'))) throw failure('invalid_dpop_proof');
    if (!payload || Array.isArray(payload) || payload.htm !== method.toUpperCase() || payload.htu !== canonicalUri(url) || !Number.isFinite(payload.iat) || now / 1000 - payload.iat > 60 || payload.iat - now / 1000 > 5 || typeof payload.jti !== 'string' || payload.jti.length < 16 || payload.jti.length > 200 || !equal(payload.ath, hash(authorization.slice(5)))) throw failure('invalid_dpop_proof');
  } catch {
    throw failure('invalid_dpop_proof');
  }
  // The caller must implement an atomic, shared NX+TTL store across API workers.
  if (!await consumeProof(hash(`${thumbprint}:${payload.jti}`), 120)) throw failure('dpop_replay');
}

/** Store transaction server-side; cookie contains only the random correlation handle. */
export function createNativeWebClient({ issuer, clientId, clientSecret, callbackUrl, store, fetcher = fetch }) {
  const base = new URL(issuer);
  if (base.protocol !== 'https:' || base.pathname !== '/') throw failure('invalid_issuer');
  async function begin({ scopes = ['openid', 'profile', 'phone', 'offline_access'], returnTo = '/', resource } = {}) {
    if (!returnTo.startsWith('/') || returnTo.startsWith('//') || returnTo.includes('\\')) throw failure('invalid_return_path');
    const transaction = { state: random(), nonce: random(), verifier: random(), returnTo, createdAt: Date.now() };
    const form = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: callbackUrl, scope: scopes.join(' '), state: transaction.state, nonce: transaction.nonce, code_challenge: hash(transaction.verifier), code_challenge_method: 'S256' });
    if (resource) form.set('resource', resource);
    const response = await fetcher(new URL('/v1/oauth/par', base), { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'error' });
    if (!response.ok) throw failure('par_failed');
    const pushed = await response.json();
    const handle = random();
    const csrf = random();
    await store.put(handle, { ...transaction, csrf, requestUri: pushed.request_uri }, 300);
    return { handle, csrf, requestUri: pushed.request_uri, cookie: `__Host-namoid-native=${handle}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=300` };
  }
  async function continueAuthorization({ handle, csrf }) {
    const item = await store.get(handle);
    if (!item || !equal(item.csrf, csrf) || Date.now() - item.createdAt > 300000) throw failure('invalid_transaction');
    const url = new URL('/oauth/authorize', base);
    url.search = new URLSearchParams({ client_id: clientId, request_uri: item.requestUri }).toString();
    return url.toString();
  }
  async function finish({ handle, code, state, responseIssuer, exchangeAndValidate, currentSubject, currentIssuer }) {
    // Atomically consume: a callback can never complete twice.
    const pending = await store.get(handle);
    if (!pending || !equal(pending.state, state) || responseIssuer !== issuer || Date.now() - pending.createdAt > 300000) throw failure('invalid_callback');
    const item = await store.take(handle);
    if (!item || !equal(item.state, state)) throw failure('invalid_callback');
    const identity = await exchangeAndValidate({ code, verifier: item.verifier, nonce: item.nonce, callbackUrl });
    if (!identity?.sub || identity.iss !== issuer) throw failure('invalid_identity');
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
    if (!pending?.confirmation || !equal(pending.ownerHandle, handle) || !equal(pending.csrf, csrf)) throw failure('invalid_confirmation');
    const item = await store.take(confirmation);
    if (!item?.confirmation) throw failure('invalid_confirmation');
    return { identity: item.identity, returnTo: item.returnTo };
  }
  async function cancelAccountSwitch({ confirmation, handle, csrf, revokeGrant }) {
    const pending = await store.get(confirmation);
    if (!pending?.confirmation || !equal(pending.ownerHandle, handle) || !equal(pending.csrf, csrf)) throw failure('invalid_confirmation');
    const item = await store.take(confirmation);
    if (!item) throw failure('invalid_confirmation');
    await revokeGrant(item.identity);
  }
  return { begin, continueAuthorization, finish, confirmAccountSwitch, cancelAccountSwitch };
}

/** Complete API authentication: compose the existing JWT verifier with request-proof validation. */
export async function authenticateDpopRequest({ verifyAccessToken, issuer, audience, ...request }) {
  if (typeof verifyAccessToken !== 'function' || !issuer || !audience) throw failure('jwt_verifier_configuration_required');
  const match = /^(Bearer|DPoP) ([^\s]+)$/.exec(request.authorization || '');
  if (!match) throw failure('invalid_token_type');
  const claims = await verifyAccessToken(match[2], { issuer, audience });
  const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
  const now = Date.now() / 1000;
  if (claims?.iss !== issuer || !audiences.includes(audience) || claims.token_use !== 'access' || !Number.isFinite(claims.exp) || claims.exp <= now || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 5))) throw failure('invalid_token');
  await verifyDpopRequest({ ...request, claims });
  return claims;
}
