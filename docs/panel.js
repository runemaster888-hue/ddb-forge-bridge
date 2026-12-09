import OBR from "./lib/obr-sdk.js";
import {
  CHANNEL, SETTINGS_KEY, STATUS_STORAGE, GAMELOG_STORAGE, DEFAULT_SETTINGS, FIELDS, FIELD_GROUPS, EXTRA_GROUPS,
  getSettings, clampInterval, readStatus, readGameLogStatus, escapeHtml, summaryLines,
} from "./lib/common.js";
import { followTheme } from "./lib/theme.js";

const $ = (id) => document.getElementById(id);

const STATES = {
  ok: ["ok", "Syncing"],
  idle: ["ok", "Ready (no tokens linked)"],
  "no-scene": ["warn", "Waiting for a scene"],
  "no-bridge": ["bad", "Chrome bridge not found"],
  "not-logged-in": ["bad", "Not signed in to D&D Beyond"],
  "rate-limited": ["warn", "Paused: D&D Beyond asked us to slow down"],
  error: ["bad", "Error"],
};

OBR.onReady(async () => {
  followTheme();
  const role = await OBR.player.getRole();
  if (role !== "GM") { $("player").hidden = false; return; }
  $("gm").hidden = false;

  buildSettingsForm();
  render(readStatus());
  renderInitiative(readGameLogStatus());
  window.addEventListener("storage", (e) => {
    if (e.key === STATUS_STORAGE) render(readStatus());
    if (e.key === GAMELOG_STORAGE) renderInitiative(readGameLogStatus());
  });
  setInterval(() => { render(readStatus()); renderInitiative(readGameLogStatus()); }, 5000); // keeps "x s ago" fresh

  $("sync").onclick = () => OBR.broadcast.sendMessage(CHANNEL, { type: "sync-now", force: true }, { destination: "LOCAL" });

  await loadSettings();
  $("reset").onclick = () => fillSettings(DEFAULT_SETTINGS);
  $("saveSettings").onclick = async () => {
    const keys = {};
    for (const f of FIELDS) keys[f.field] = $(`k-${f.field}`).value.trim().toUpperCase() || DEFAULT_SETTINGS.keys[f.field];
    const groups = {};
    for (const g of [...FIELD_GROUPS, ...EXTRA_GROUPS]) groups[g.group] = g.always ? true : $(`g-${g.group}`).checked;
    await OBR.room.setMetadata({ [SETTINGS_KEY]: { intervalSec: clampInterval($("interval").value), keys, groups } });
    await OBR.broadcast.sendMessage(CHANNEL, { type: "sync-now" }, { destination: "LOCAL" });
    OBR.notification.show("Settings saved.", "SUCCESS");
    await loadSettings();
  };

  const meta = await OBR.room.getMetadata();
  const system = meta["com.battle-system.forge/SystemName"];
  $("system").textContent = system ? `Forge system loaded in this room: ${system}` : "Forge's room settings weren't found. Is Forge! enabled in this room?";
});

function buildSettingsForm() {
  $("groups").innerHTML = [...FIELD_GROUPS, ...EXTRA_GROUPS].map((g) => `
    <label class="check"><input type="checkbox" id="g-${g.group}" ${g.always ? "checked disabled" : ""} /> ${escapeHtml(g.label)}${g.always ? " <span class=\"small\">(always on)</span>" : ""}</label>
  `).join("");
  $("codes").innerHTML = FIELD_GROUPS.map((g) => `
    <label>${escapeHtml(g.label)}</label>
    <div class="grid4">${g.fields.map((f) => `
      <div><label for="k-${f.field}" class="tiny">${escapeHtml(f.label)}</label><input id="k-${f.field}" /></div>`).join("")}
    </div>`).join("");
}

async function loadSettings() { fillSettings(await getSettings()); }
function fillSettings(s) {
  $("interval").value = s.intervalSec;
  for (const f of FIELDS) $(`k-${f.field}`).value = s.keys[f.field];
  for (const g of [...FIELD_GROUPS, ...EXTRA_GROUPS]) if (!g.always) $(`g-${g.group}`).checked = s.groups[g.group] !== false;
}

function ago(t) {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  return s < 5 ? "just now" : s < 120 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
}

function render(st) {
  if (!st) return;
  const stale = Date.now() - st.at > 150_000; // longest check interval is 120 s
  const [cls, label] = stale ? ["warn", "Not running. Is this room open in Owlbear?"] : STATES[st.state] ?? ["bad", st.state];
  $("dot").className = `dot ${cls}`;
  $("state").textContent = label;
  $("detail").textContent = [st.message, `Last check ${ago(st.at)}.`].filter(Boolean).join(" ");

  const rows = st.tokens ?? [];
  if (!rows.length) {
    $("tokens").innerHTML = `<p class="hint">None yet. Right-click a player's token and choose <b>Link D&amp;D Beyond character</b>.</p>`;
    return;
  }
  $("tokens").innerHTML = rows.map((r) => {
    const l = r.last;
    const hp = l ? `${l.hp}/${l.maxHp}${l.tempHp ? ` <span class="small">+${l.tempHp} temp</span>` : ""}` : "–";
    const ac = l ? `${l.ac}${r.acOverride != null ? "*" : ""}` : "–";
    const err = r.error ? `<div class="err">${escapeHtml(r.error.message ?? r.error.code)}</div>` : "";
    const title = r.acParts ? ` title="AC from: ${escapeHtml(r.acParts.join(", "))}"` : "";
    const extra = summaryLines(l).map((t) => `<div class="small">${escapeHtml(t)}</div>`).join("");
    return `
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <div><b>${escapeHtml(r.token)}</b> <span class="small">${escapeHtml(r.name ?? `#${r.ddbId}`)}</span></div>
          <div class="stats" style="flex:0 0 auto"><span>HP <b>${hp}</b></span><span${title}>AC <b>${ac}</b></span></div>
        </div>
        ${extra ? `<div style="margin-top:4px">${extra}</div>` : ""}
        ${err}
      </div>`;
  }).join("") + (rows.some((r) => r.acOverride != null) ? `<p class="small">* AC override set on that token.</p>` : "");
}

const CONN = {
  open: ["ok", "Listening"],
  connecting: ["warn", "Connecting…"],
  idle: ["warn", "Connecting…"],
  closed: ["warn", "Reconnecting…"],
  error: ["bad", "Not connected"],
};

function renderInitiative(st) {
  const box = $("initiative");
  if (!st) return;
  if (Date.now() - st.at > 30_000) {
    box.innerHTML = `<p class="hint">Not running. Is this room open in Owlbear in the browser with the bridge?</p>`;
    return;
  }
  if (st.state !== "ok") {
    box.innerHTML = `<p class="err">${escapeHtml(st.message ?? st.state)}</p>`;
    return;
  }
  if (!st.on) {
    box.innerHTML = `<p class="hint">Off. Switch it on under Settings → What to sync.</p>`;
    return;
  }
  const parts = [];
  if (!st.campaigns.length) {
    parts.push(`<p class="hint">Waiting for linked characters that are in a D&amp;D Beyond campaign.</p>`);
  }
  for (const c of st.campaigns) {
    const [cls, label] = CONN[c.state] ?? ["bad", c.state];
    const via = c.state === "open" && c.mode === "tab" ? " (through your dndbeyond.com tab)" : "";
    parts.push(`
      <div class="row" style="justify-content:flex-start;gap:8px;margin:4px 0">
        <span class="pill" style="flex:0 0 auto"><span class="dot ${cls}"></span>${label}</span>
        <span class="small">${escapeHtml(c.name ?? `Campaign ${c.id}`)} Game Log${via}</span>
      </div>
      ${c.error && c.state !== "open" ? `<div class="err">${escapeHtml(c.error)}</div>` : ""}`);
  }
  if (st.notInCampaign) {
    parts.push(`<p class="small">${st.notInCampaign} linked character${st.notInCampaign > 1 ? "s aren't" : " isn't"} in a D&amp;D Beyond campaign, so their rolls can't be picked up.</p>`);
  }
  if (st.lastInits?.length) {
    parts.push(`<div class="card">${st.lastInits.map((r) =>
      `<div class="row" style="justify-content:space-between"><span>${escapeHtml(r.tokens.join(", "))}</span><span style="flex:0 0 auto"><b>${r.total}</b> <span class="small">${ago(r.at)}</span></span></div>`).join("")}</div>`);
  } else if (st.campaigns.some((c) => c.state === "open")) {
    parts.push(`<p class="hint">Initiative rolled on a linked character's sheet goes straight into Forge.</p>`);
  }
  if (st.recent?.length) {
    parts.push(`<details><summary>Latest Game Log rolls</summary>${st.recent.map((r) =>
      `<div class="small">${escapeHtml(r.characterName || `#${r.characterId}`)}: ${escapeHtml(r.action || "roll")} = ${r.total}</div>`).join("")}</details>`);
  }
  box.innerHTML = parts.join("");
}
