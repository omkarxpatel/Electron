import type { FeedMessage } from './types';

/**
 * The preload relays the port it receives from main as
 * `window.postMessage('av:stage-port', '*', ports)`, because a MessagePort
 * cannot cross contextBridge. Anything else on `message` is not ours: a page
 * can be posted to by any frame, so the source, the tag and the port count are
 * all checked before a port is trusted with the show.
 *
 * The listener is registered when this module is evaluated, not when a
 * component subscribes. Main links on `did-finish-load`, and with React 19's
 * concurrent root the effect that subscribes can run AFTER that event: the
 * relayed message then arrives with nobody listening and the feed stays dead
 * until the next reload. Module scripts run before the load event, so nothing
 * can be missed, and the newest port is held for whoever subscribes late.
 */
let held: MessagePort | null = null;
const subscribers = new Set<(port: MessagePort) => void>();

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window || ev.data !== 'av:stage-port' || ev.ports.length !== 1) return;
  // Main re-makes the pair on every reload; the older port goes nowhere.
  held?.close();
  held = ev.ports[0];
  for (const cb of [...subscribers]) cb(held);
});

// The Stage closing kills the port's far end. Still held, it would be handed
// to the next subscriber (a dev HMR remount of useStageFeed), which starts a
// 60 Hz timer posting into nothing. Only the main window ever hears this.
window.api?.stage?.onClosed(() => {
  held?.close();
  held = null;
});

export function onFeedPort(cb: (port: MessagePort) => void): () => void {
  subscribers.add(cb);
  if (held !== null) cb(held);
  return () => {
    subscribers.delete(cb);
  };
}

export function connectFeed(onMessage: (m: FeedMessage) => void): () => void {
  let current: MessagePort | null = null;
  const off = onFeedPort((port) => {
    if (current !== null && current !== port) current.onmessage = null;
    current = port;
    port.onmessage = (ev: MessageEvent) => onMessage(ev.data as FeedMessage);
    port.start();
  });
  return () => {
    off();
    // Detach, don't close: the port is held for the next subscriber, and
    // StrictMode mounts, unmounts and mounts again.
    if (current !== null) current.onmessage = null;
    current = null;
  };
}
