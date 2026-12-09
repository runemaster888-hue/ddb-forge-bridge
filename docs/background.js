import OBR from "./lib/obr-sdk.js";
import * as bridge from "./lib/bridge.js";
import { LINK_KEY, CHANNEL, FORGE_NS, FORGE_INIT, FIELDS, GAMELOG_STORAGE, getSettings, writeStatus, asset } from "./lib/common.js";

const LINK_POPOVER = "rodeo.ddb-forge-bridge/link";
let role = "PLAYER";
let busy = false;
let nextPollAt = 0;
let forceNext = false;
const campaignOf = new Map(); // D&D Beyond character id -> { id, name, dmUserId } or null (no campaign), from stat syncs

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
        height: 600,
        anchorElementId: elementId,
      });
    },
  });

  // The panel and link popover ask for an immediate sync after a change.
  OBR.broadcast.onMessage(CHANNEL, ({ data }) => {
    if (data?.type === "sync-now") { forceNext = forceNext || !!data.force; nextPollAt = 0; }
  });

  setInterval(tick, 1000);
  setInterval(rollTick, 2000);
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
  for (const [id, r] of Object.entries(results)) if (r && !r.error) campaignOf.set(Number(id), r.campaign?.id ? r.campaign : null);
  const writes = [];
  for (const item of items) {
    const link = item.metadata[LINK_KEY];
    const s = results[link.ddbId];
    if (!s || s.error) continue;
    // Values for every field whose group is switched on (undefined = an older bridge
    // that doesn't send this value yet; skip it).
    const enabled = FIELDS.filter((f) => settings.groups[f.group]);
    const desired = {};
    for (const f of enabled) {
      const v = f.from(s, link);
      if (v !== undefined && v !== null) desired[f.field] = v;
    }
    // Only write a value when D&D Beyond changed it since the last sync (or Forge has
    // nothing yet), so an edit made by hand in Forge sticks until the sheet changes.
    const last = force ? {} : link.last ?? {};
    const changed = enabled.filter((f) => {
      if (!(f.field in desired)) return false;
      const forgeValue = item.metadata[FORGE_NS + settings.keys[f.field]];
      if (f.skipZero && desired[f.field] === 0 && forgeValue === undefined) return false; // no "Fly 0" on cards
      return desired[f.field] !== last[f.field] || forgeValue === undefined;
    }).map((f) => f.field);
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

// ---------------------------------------------------------------------------------------
// Initiative from D&D Beyond's Game Log
// ---------------------------------------------------------------------------------------

let rollBusy = false;
let cursor = { epoch: null, since: null };
const lastInits = []; // newest first, for the panel

async function rollTick() {
  if (rollBusy || role !== "GM") return;
  rollBusy = true;
  try {
    const settings = await getSettings();
    const on = settings.groups.initiative !== false && (await OBR.scene.isReady());
    const items = on ? await OBR.scene.items.getItems((i) => i.metadata?.[LINK_KEY]?.ddbId) : [];
    const linkedIds = new Set(items.map((i) => Number(i.metadata[LINK_KEY].ddbId)));
    const campaigns = [...new Map([...linkedIds].map((id) => campaignOf.get(id)).filter(Boolean).map((c) => [c.id, c])).values()];
    const notInCampaign = [...linkedIds].filter((id) => campaignOf.get(id) === null);

    let reply;
    try {
      reply = await bridge.gamelog(campaigns, cursor.since, cursor.epoch);
    } catch (e) {
      return writeStatus({ state: e.code ?? "error", message: e.message, on, at: Date.now() }, GAMELOG_STORAGE);
    }
    cursor = { epoch: reply.epoch, since: reply.seq };

    const writes = new Map(); // itemId -> total (last roll wins)
    for (const roll of on ? reply.events ?? [] : []) {
      if (!/\binitiative\b/i.test(roll.action) || roll.entityType === "monster") continue;
      const total = Math.max(1, Math.round(roll.total)); // Forge reads 0 as "not rolled"
      const targets = items.filter((i) => Number(i.metadata[LINK_KEY].ddbId) === roll.characterId);
      for (const i of targets) writes.set(i.id, total);
      if (targets.length) {
        lastInits.unshift({ name: roll.characterName, total, tokens: targets.map((i) => i.text?.plainText || i.name), at: Date.now() });
        lastInits.length = Math.min(lastInits.length, 6);
      }
    }
    if (writes.size) {
      await OBR.scene.items.updateItems([...writes.keys()], (drafts) => {
        for (const d of drafts) d.metadata[FORGE_INIT] = writes.get(d.id);
      });
    }
    writeStatus({
      state: "ok", on, at: Date.now(),
      campaigns: reply.campaigns ?? [],
      notInCampaign: notInCampaign.length,
      recent: reply.recent ?? [],
      lastInits,
    }, GAMELOG_STORAGE);
  } catch (e) {
    writeStatus({ state: "error", message: String(e?.message ?? e), at: Date.now() }, GAMELOG_STORAGE);
  } finally {
    rollBusy = false;
  }
}
