export interface Identity { iss: string; sub: string; [key: string]: unknown }
export interface TransactionStore {
  put(key: string, value: Record<string, unknown>, ttlSeconds: number): Promise<unknown>;
  get(key: string): Promise<Record<string, any> | undefined | null>;
  take(key: string): Promise<Record<string, any> | undefined | null>;
}
export interface NativeWebOptions {
  issuer: string; clientId: string; clientSecret: string; callbackUrl: string;
  store: TransactionStore; fetcher?: typeof fetch;
}
export interface BrowserTransaction { handle: string; csrf: string; requestUri: string; cookie: string }
export interface EstablishedIdentity { identity: Identity; returnTo: string }
export interface AccountSwitch { requiresAccountSwitch: true; confirmation: string; csrf: string }
export function canonicalUri(value: string): string;
export function verifyDpopRequest(options: {
  authorization: string; proof?: string; method: string; url: string;
  claims: Record<string, any>; consumeProof(key: string, ttlSeconds: number): Promise<boolean>; now?: number;
}): Promise<void>;
export function createNativeWebClient(options: NativeWebOptions): {
  begin(options?: { scopes?: string[]; returnTo?: string; resource?: string }): Promise<BrowserTransaction>;
  continueAuthorization(options: { handle: string; csrf: string }): Promise<string>;
  finish(options: {
    handle: string; code: string; state: string; responseIssuer: string;
    currentSubject?: string; currentIssuer?: string;
    exchangeAndValidate(input: { code: string; verifier: string; nonce: string; callbackUrl: string }): Promise<Identity>;
  }): Promise<EstablishedIdentity | AccountSwitch>;
  confirmAccountSwitch(options: { confirmation: string; handle: string; csrf: string }): Promise<EstablishedIdentity>;
  cancelAccountSwitch(options: { confirmation: string; handle: string; csrf: string; revokeGrant(identity: Identity): Promise<unknown> }): Promise<void>;
};
export function authenticateDpopRequest(options: {
  verifyAccessToken(token: string, expected: { issuer: string; audience: string }): Promise<Record<string, any>>;
  issuer: string; audience: string; authorization: string; proof?: string; method: string; url: string;
  consumeProof(key: string, ttlSeconds: number): Promise<boolean>;
}): Promise<Record<string, any>>;
