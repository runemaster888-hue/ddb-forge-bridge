/**
 * Talks to the "D&D Beyond → Forge Bridge" Chrome extension.
 *
 * The Chrome extension injects a small content script into this extension's own
 * frames (only when they sit inside owlbear.rodeo). We talk to it with
 * window.postMessage on our own window; it relays to the Chrome extension, which
 * reads D&D Beyond with the GM's own login and answers with HP/AC numbers.
 */
const CHANNEL = "ddb-forge-bridge";
const pending = new Map();
let seq = 0;

window.addEventListener("message", (ev) => {
  const d = ev.data;
  if (ev.source !== window || d?.channel !== CHANNEL || d.dir !== "from-bridge") return;
  const p = pending.get(d.reqId);
  if (!p) return;
  pending.delete(d.reqId);
  clearTimeout(p.timer);
  if (d.error) p.reject(new BridgeError(d.error.code ?? "bridge-error", d.error.message));
  else p.resolve(d.payload);
});

export class BridgeError extends Error {
  constructor(code, message) { super(message ?? code); this.code = code; }
}

function call(payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const reqId = `${Date.now()}-${++seq}`;
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new BridgeError("no-bridge", "The Chrome bridge extension didn't answer. Is it installed and enabled in this browser?"));
    }, timeoutMs);
    pending.set(reqId, { resolve, reject, timer });
    window.postMessage({ channel: CHANNEL, dir: "to-bridge", reqId, payload }, location.origin);
  });
}

/** Resolves to { version } when the Chrome bridge is present. */
export const hello = () => call({ type: "hello" }, 1500);

/**
 * Asks the bridge for the current stats of these D&D Beyond character ids.
 * Resolves to { results: { [id]: { name, hp, maxHp, tempHp, ac, acParts } | { error } } }.
 */
export const poll = (ids, { force = false } = {}) => call({ type: "poll", ids, force }, 30000);

/**
 * Keeps the bridge listening to these campaigns' Game Logs and collects new rolls.
 * Resolves to { epoch, seq, events: [roll], campaigns: [status], recent: [roll] }.
 */
export const gamelog = (campaigns, since, epoch) => call({ type: "gamelog", campaigns, since, epoch }, 5000);
