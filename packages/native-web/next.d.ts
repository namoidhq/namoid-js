import type { Identity, NativeWebOptions } from './index.js';
export function createNextNativeWebHandlers(options: NativeWebOptions & {
  origin: string; bridgeScriptUrl?: string;
  readSession(request: Request): Promise<Identity | undefined>;
  exchangeAndValidate(input: { code: string; verifier: string; nonce: string; callbackUrl: string }): Promise<Identity>;
  establishSession(identity: Identity, returnTo: string, request: Request): Promise<Response>;
  revokeGrant(identity: Identity): Promise<unknown>;
}): Record<'bootstrapGET' | 'continuePOST' | 'callbackGET' | 'confirmPOST' | 'cancelPOST', (request: Request) => Promise<Response>>;
export function validateWebSession(options: { issuer: string; accessToken: string; expectedSubject: string; fetcher?: typeof fetch }): Promise<Identity>;
