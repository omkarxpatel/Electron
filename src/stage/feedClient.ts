import type { FeedMessage } from './types';

/**
 * The preload relays the port it receives from main as
 * `window.postMessage('av:stage-port', '*', ports)`, because a MessagePort
 * cannot cross contextBridge. Anything else on `message` is not ours: a page
 * can be posted to by any frame, so the source, the tag and the port count are
 * all checked before a port is trusted with the show.
 */
export function onFeedPort(cb: (port: MessagePort) => void): () => void {
  const handler = (ev: MessageEvent): void => {
    if (ev.source !== window || ev.data !== 'av:stage-port' || ev.ports.length !== 1) return;
    cb(ev.ports[0]);
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}

/** Main re-makes the pair on every reload, so a new port replaces the old one. */
export function connectFeed(onMessage: (m: FeedMessage) => void): () => void {
  let current: MessagePort | null = null;
  const off = onFeedPort((port) => {
    current?.close();
    current = port;
    port.onmessage = (ev: MessageEvent) => onMessage(ev.data as FeedMessage);
    port.start();
  });
  return () => {
    off();
    current?.close();
    current = null;
  };
}
