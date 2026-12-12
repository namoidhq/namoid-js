import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createNativeWebClient, verifyDpopRequest } from './index.mjs';
const hash = value => createHash('sha256').update(value).digest('base64url');

test('sender-constrained tokens require a signed, matching, single-use request proof', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const thumbprint = hash(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
  const header = Buffer.from(JSON.stringify({ typ: 'dpop+jwt', alg: 'ES256', jwk })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: Math.floor(Date.now()/1000), jti: randomUUID(), htm: 'GET', htu: 'https://api.example/items', ath: hash('access') })).toString('base64url');
  const input = `${header}.${payload}`;
  const proof = `${input}.${sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  const seen = new Set();
  const consumeProof = async key => { if (seen.has(key)) return false; seen.add(key); return true; };
  const request = { authorization: 'DPoP access', proof, method: 'GET', url: 'https://api.example/items?x=1', claims: { cnf: { jkt: thumbprint } }, consumeProof };
  await verifyDpopRequest(request);
  await assert.rejects(verifyDpopRequest(request), /dpop_replay/);
  await assert.rejects(verifyDpopRequest({ ...request, authorization: 'Bearer access' }), /invalid_dpop_proof/);
  await assert.rejects(verifyDpopRequest({ ...request, method: 'POST' }), /invalid_dpop_proof/);
});

test('BFF owns PKCE and confirms account changes only in the originating browser transaction', async () => {
  const records = new Map();
  const store = { put: async (key, value) => records.set(key, value), get: async key => records.get(key), take: async key => { const value = records.get(key); records.delete(key); return value; } };
  let form;
  const client = createNativeWebClient({ issuer: 'https://issuer.example', clientId: 'web', clientSecret: 'server-secret', callbackUrl: 'https://app.example/callback', store, fetcher: async (_, request) => { form = request.body; return { ok: true, json: async () => ({ request_uri: 'urn:ietf:params:oauth:request_uri:reference' }) }; } });
  const started = await client.begin();
  assert.ok(form.get('code_challenge'));
  assert.equal(started.verifier, undefined);
  assert.match(started.cookie, /Secure; HttpOnly; SameSite=Lax/);
  await assert.rejects(client.continueAuthorization({ handle: started.handle, csrf: 'wrong' }));
  const transaction = records.get(started.handle);
  await assert.rejects(client.finish({ handle: started.handle, code: 'code', state: 'wrong', responseIssuer: 'https://issuer.example', exchangeAndValidate: async () => { throw new Error('must_not_exchange'); } }), /invalid_callback/);
  assert.ok(records.has(started.handle));
  const confirmation = await client.finish({ handle: started.handle, code: 'code', state: transaction.state, responseIssuer: 'https://issuer.example', currentSubject: 'previous-user', exchangeAndValidate: async args => { assert.equal(hash(args.verifier), form.get('code_challenge')); return { sub: 'new-user', iss: 'https://issuer.example' }; } });
  assert.equal(confirmation.requiresAccountSwitch, true);
  await assert.rejects(client.confirmAccountSwitch({ confirmation: confirmation.confirmation, handle: 'other-browser', csrf: started.csrf }));
  const completed = await client.confirmAccountSwitch({ confirmation: confirmation.confirmation, handle: started.handle, csrf: started.csrf });
  assert.equal(completed.identity.sub, 'new-user');
  await assert.rejects(client.confirmAccountSwitch({ confirmation: confirmation.confirmation, handle: started.handle, csrf: started.csrf }));
});

test('API authentication requires JWT verification and bound request proof together', async () => {
  const { authenticateDpopRequest } = await import('./index.mjs');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const jkt = hash(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ typ: 'dpop+jwt', alg: 'ES256', jwk })}.${encode({ iat: Math.floor(Date.now()/1000), jti: randomUUID(), htm: 'GET', htu: 'https://api.example/items', ath: hash('access') })}`;
  const proof = `${unsigned}.${sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  const claims = { iss: 'https://issuer.example', aud: 'https://api.example', exp: Date.now()/1000+60, token_use: 'access', cnf: { jkt } };
  let verified = 0;
  let consumed = 0;
  const request = { issuer: claims.iss, audience: claims.aud, authorization: 'DPoP access', proof, method: 'GET', url: 'https://api.example/items', consumeProof: async () => { consumed++; return true; }, verifyAccessToken: async (token, expected) => { assert.equal(token, 'access'); assert.equal(expected.issuer, claims.iss); assert.equal(expected.audience, claims.aud); verified++; return claims; } };
  assert.equal(await authenticateDpopRequest(request), claims);
  assert.equal(verified, 1);
  await assert.rejects(authenticateDpopRequest({ ...request, verifyAccessToken: undefined }), /jwt_verifier_configuration_required/);
  await assert.rejects(authenticateDpopRequest({ ...request, verifyAccessToken: async () => ({ ...claims, aud: 'https://unrelated.example' }) }), /invalid_token/);
  await assert.rejects(authenticateDpopRequest({ ...request, proof: undefined }), /invalid_dpop_proof/);
  assert.equal(consumed, 1);
});
