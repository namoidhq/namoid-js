export function attachNativeBridge(options: {
  nativeOrigin: string; expectedLaunchId: string; requestUri: string; csrf: string; continueUrl: string;
}): () => void;
