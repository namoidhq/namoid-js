/** Browser-only bootstrap. Native Android uses a verified CustomTabsSession channel. */
export function attachNativeBridge({ nativeOrigin, expectedLaunchId, requestUri, csrf, continueUrl }) {
  if (new URL(nativeOrigin).origin !== nativeOrigin || new URL(continueUrl, location.origin).origin !== location.origin) throw new Error('invalid_bridge_origin');
  let port;
  let completed = false;
  const onMessage = event => {
    let first; try { first = JSON.parse(event.data); } catch { return; }
    if (event.origin !== nativeOrigin || first?.type !== 'namoid.connect' || first.launchId !== expectedLaunchId || event.ports.length !== 1 || port) return;
    port = event.ports[0];
    port.onmessage = async event => {
      let data; try { data = JSON.parse(event.data); } catch { return; }
      if (completed || data?.type !== 'namoid.authorization_ready' || data.launchId !== expectedLaunchId || data.requestUri !== requestUri) return;
      completed = true;
      port.close();
      const response = await fetch(continueUrl, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf }) });
      if (!response.ok) throw new Error('native_completion_failed');
      const { authorizationUrl } = await response.json();
      location.assign(authorizationUrl);
    };
    port.start();
    port.postMessage(JSON.stringify({ type: 'namoid.authorization_request', launchId: expectedLaunchId, requestUri }));
  };
  window.addEventListener('message', onMessage);
  const dispose = () => { window.removeEventListener('message', onMessage); port?.close(); };
  window.addEventListener('pagehide', dispose, { once: true });
  return dispose;
}
