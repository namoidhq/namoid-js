import { authenticateDpopRequest, createNativeWebClient, type TransactionStore } from '@namoidhq/native-web';
import { createNextNativeWebHandlers } from '@namoidhq/native-web/next';
import { attachNativeBridge } from '@namoidhq/native-web/twa-bridge';
const store: TransactionStore = {put: async () => {}, get: async () => undefined, take: async () => undefined};
const options = {issuer: 'https://issuer.example', clientId: 'web', clientSecret: 'secret', callbackUrl: 'https://app.example/callback', store};
createNativeWebClient(options).begin();
createNextNativeWebHandlers({...options, origin: 'https://app.example', readSession: async () => undefined,
  exchangeAndValidate: async () => ({iss: options.issuer, sub: 'user'}),
  establishSession: async () => new Response(null), revokeGrant: async () => {}});
attachNativeBridge({nativeOrigin: 'https://app.example', expectedLaunchId: 'launch', requestUri: 'reference', csrf: 'csrf', continueUrl: '/continue'});
// @ts-expect-error a JWT signature verifier must be provided for API authentication
authenticateDpopRequest({issuer: 'https://issuer.example', audience: 'api', authorization: 'DPoP token', method: 'GET', url: 'https://api.example', consumeProof: async () => true});
