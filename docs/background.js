import OBR from "./lib/obr-sdk.js";
import * as bridge from "./lib/bridge.js";
import { LINK_KEY, CHANNEL, FORGE_NS, FIELDS, getSettings, writeStatus, asset } from "./lib/common.js";

const LINK_POPOVER = "rodeo.ddb-forge-bridge/link";
let role = "PLAYER";
let busy = false;
let nextPollAt = 0;
let forceNext = false;

OBR.onReady(async () => {
  role = await OBR.player.getRole();
  OBR.player.onChange((p) => { role = p.role; });

  const linked = { key: ["metadata", LINK_KEY], value: undefined, operator: "!=" };
  const unlinked = { key: ["metadata", LINK_KEY], value: undefined };
  const isToken = [{ key: "layer", value: "CHARACTER" }];
  OBR.contextMenu.create({
    id: "rodeo.ddb-forge-bridge/context",
    icons: [
      { icon: asset("icon.svg"), label: "Edit D&D Beyond link", filter: { roles: ["GM"], max: 1, every: [linked, ...isToken] } },
      { icon: asset("icon.svg"), label: "Link D&D Beyond character", filter: { roles: ["GM"], max: 1, every: [unlinked, ...isToken] } },
    ],
    onClick: (ctx, elementId) => {
      const item = ctx.items[0];
      OBR.popover.open({
        id: LINK_POPOVER,
        url: asset(`link.html?itemId=${encodeURIComponent(item.id)}`),
        width: 340,
        height: 470,
        anchorElementId: elementId,
      });
    },
  });

  // The panel and link popover ask for an immediate sync after a change.
  OBR.broadcast.onMessage(CHANNEL, ({ data }) => {
    if (data?.type === "sync-now") { forceNext = forceNext || !!data.force; nextPollAt = 0; }
  });

  setInterval(tick, 1000);
});

async function tick() {
  if (busy || role !== "GM" || Date.now() < nextPollAt) return;
  busy = true;
  const force = forceNext;
  forceNext = false;
  try {
    const settings = await getSettings();
    nextPollAt = Date.now() + settings.intervalSec * 1000;
    if (!(await OBR.scene.isReady())) return writeStatus({ state: "no-scene", at: Date.now() });
    await syncOnce(settings, force);
  } catch (e) {
    writeStatus({ state: "error", message: String(e?.message ?? e), at: Date.now() });
  } finally {
    busy = false;
  }
}

async function syncOnce(settings, force) {
  const items = await OBR.scene.items.getItems((i) => i.metadata?.[LINK_KEY]?.ddbId);
  if (!items.length) return writeStatus({ state: "idle", tokens: [], at: Date.now() });

  const ids = [...new Set(items.map((i) => i.metadata[LINK_KEY].ddbId))];
  let reply;
  try {
    reply = await bridge.poll(ids, { force });
  } catch (e) {
    return writeStatus({ state: e.code ?? "error", message: e.message, tokens: tokenRows(items), at: Date.now() });
  }
  if (reply?.error) {
    return writeStatus({ state: reply.error.code ?? "error", message: reply.error.message, tokens: tokenRows(items), at: Date.now() });
  }

  const results = reply?.results ?? {};
  const writes = [];
  for (const item of items) {
    const link = item.metadata[LINK_KEY];
    const s = results[link.ddbId];
    if (!s || s.error) continue;
    const desired = {
      hp: s.hp,
      maxHp: s.maxHp,
      tempHp: s.tempHp,
      ac: Number.isFinite(link.acOverride) ? link.acOverride : s.ac,
    };
    // Only write a value when D&D Beyond changed it since the last sync (or Forge has
    // nothing yet), so an edit made by hand in Forge sticks until the sheet changes.
    const last = force ? {} : link.last ?? {};
    const changed = FIELDS.map((f) => f.field).filter((f) => {
      const forgeValue = item.metadata[FORGE_NS + settings.keys[f]];
      return desired[f] !== last[f] || forgeValue === undefined;
    });
    const sameName = link.name === s.name;
    if (changed.length || !sameName) writes.push({ id: item.id, desired, changed, name: s.name });
  }

  if (writes.length) {
    const byId = new Map(writes.map((w) => [w.id, w]));
    await OBR.scene.items.updateItems([...byId.keys()], (drafts) => {
      for (const d of drafts) {
        const w = byId.get(d.id);
        for (const f of w.changed) d.metadata[FORGE_NS + settings.keys[f]] = w.desired[f];
        d.metadata[LINK_KEY] = { ...d.metadata[LINK_KEY], last: w.desired, name: w.name, syncedAt: new Date().toISOString() };
      }
    });
  }

  const fresh = writes.length ? await OBR.scene.items.getItems(items.map((i) => i.id)) : items;
  writeStatus({ state: "ok", tokens: tokenRows(fresh, results), wrote: writes.length, at: Date.now() });
}

function tokenRows(items, results = {}) {
  return items.map((i) => {
    const link = i.metadata[LINK_KEY];
    const s = results[link.ddbId];
    return {
      itemId: i.id,
      token: i.text?.plainText || i.name,
      ddbId: link.ddbId,
      name: s?.name ?? link.name ?? null,
      error: s?.error ?? null,
      acOverride: Number.isFinite(link.acOverride) ? link.acOverride : null,
      acParts: s?.acParts ?? null,
      last: link.last ?? null,
      syncedAt: link.syncedAt ?? null,
    };
  });
}
