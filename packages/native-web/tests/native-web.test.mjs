import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createNativeWebClient, verifyDpopRequest } from '@namoidhq/native-web';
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
  const { authenticateDpopRequest } = await import('@namoidhq/native-web');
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


test('malformed public keys never escape as crypto/parser errors', async () => {
  for (const jwk of [null, [], 'invalid', 0, true, {}, {kty:'EC', crv:'P-256',x:'x',y:'y',d:''}]) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const proof = `${encode({typ:'dpop+jwt',alg:'ES256',jwk})}.${encode({})}.aW52YWxpZA`;
    let consumed = 0;
    await assert.rejects(verifyDpopRequest({authorization:'DPoP access',proof,method:'GET',url:'https://api.example',claims:{cnf:{jkt:'expected'}},consumeProof:async()=>{consumed++;return true;}}), error => error.code === 'invalid_dpop_proof');
    assert.equal(consumed,0);
  }
});

test('malformed confirmation is rejected instead of downgraded to Bearer', async () => {
  for (const cnf of [null,{},[], 'invalid',{jkt:0},{jkt:''}]) {
    await assert.rejects(verifyDpopRequest({authorization:'Bearer access',method:'GET',url:'https://api.example',claims:{cnf},consumeProof:async()=>{throw new Error('must_not_consume');}}), error => error.code === 'invalid_token');
  }
});

test('Unicode CSRF input fails safely without consuming the transaction', async () => {
  const records = new Map();
  const store = {put:async(k,v)=>records.set(k,v),get:async k=>records.get(k),take:async k=>{const v=records.get(k);records.delete(k);return v;}};
  const client=createNativeWebClient({issuer:'https://issuer.example',clientId:'web',clientSecret:'secret',callbackUrl:'https://app.example/callback',store,fetcher:async()=>({ok:true,json:async()=>({request_uri:'urn:ietf:params:oauth:request_uri:reference'})})});
  const tx=await client.begin();
  await assert.rejects(client.continueAuthorization({handle:tx.handle,csrf:'é'.repeat(tx.csrf.length)}), error => error.code === 'invalid_transaction');
  assert.ok(records.has(tx.handle));
});

test('browser bridge ignores mismatches and continues exactly once', async t => {
  const {attachNativeBridge}=await import('@namoidhq/native-web/twa-bridge');
  const listeners=new Map();let posted=0,continued=0,navigated=0;
  const saved={window:globalThis.window,location:globalThis.location,fetch:globalThis.fetch};
  globalThis.window={addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n)};
  globalThis.location={origin:'https://app.example',assign:url=>{assert.equal(url,'https://issuer.example/oauth/authorize');navigated++;}};
  globalThis.fetch=async (url,options)=>{assert.equal(url,'/continue');assert.equal(options.credentials,'same-origin');assert.deepEqual(JSON.parse(options.body),{csrf:'csrf'});continued++;return{ok:true,json:async()=>({authorizationUrl:'https://issuer.example/oauth/authorize'})};};
  t.after(()=>{for(const[name,value]of Object.entries(saved)){if(value===undefined)delete globalThis[name];else globalThis[name]=value;}});
  const port={close(){},start(){},postMessage(message){assert.equal(JSON.parse(message).requestUri,'reference');posted++;}};
  const dispose=attachNativeBridge({nativeOrigin:'https://app.example',expectedLaunchId:'launch',requestUri:'reference',csrf:'csrf',continueUrl:'/continue'});
  const message=(origin,launchId)=>({origin,ports:[port],data:JSON.stringify({type:'namoid.connect',launchId})});
  listeners.get('message')(message('https://attacker.example','launch'));
  listeners.get('message')(message('https://app.example','wrong'));
  assert.equal(posted,0);
  listeners.get('message')(message('https://app.example','launch'));
  assert.equal(posted,1);
  await port.onmessage({data:JSON.stringify({type:'namoid.authorization_ready',launchId:'wrong',requestUri:'reference'})});
  assert.equal(continued,0);
  const ready={data:JSON.stringify({type:'namoid.authorization_ready',launchId:'launch',requestUri:'reference'})};
  await Promise.all([port.onmessage(ready),port.onmessage(ready)]);
  assert.equal(continued,1);assert.equal(navigated,1);
  dispose();assert.equal(listeners.has('message'),false);
});

test('browser resolution blocks the server entry but permits the standalone bridge', async () => {
  const {spawnSync}=await import('node:child_process');
  const rejected=spawnSync(process.execPath,['--conditions=browser','--input-type=module','-e',"await import('@namoidhq/native-web')"],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
  assert.notEqual(rejected.status,0);assert.match(rejected.stderr,/ERR_PACKAGE_PATH_NOT_EXPORTED/);
  const allowed=spawnSync(process.execPath,['--conditions=browser','--input-type=module','-e',"const {attachNativeBridge}=await import('@namoidhq/native-web/twa-bridge');if(typeof attachNativeBridge!=='function')process.exit(1)"],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
  assert.equal(allowed.status,0,allowed.stderr);
});
