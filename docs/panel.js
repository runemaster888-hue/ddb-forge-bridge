import OBR from "./lib/obr-sdk.js";
import { CHANNEL, SETTINGS_KEY, STATUS_STORAGE, DEFAULT_SETTINGS, FIELDS, getSettings, clampInterval, readStatus, escapeHtml } from "./lib/common.js";
import { followTheme } from "./lib/theme.js";

const $ = (id) => document.getElementById(id);

const STATES = {
  ok: ["ok", "Syncing"],
  idle: ["ok", "Ready (no tokens linked)"],
  "no-scene": ["warn", "Waiting for a scene"],
  "no-bridge": ["bad", "Chrome bridge not found"],
  "not-logged-in": ["bad", "Not signed in to D&D Beyond"],
  error: ["bad", "Error"],
};

OBR.onReady(async () => {
  followTheme();
  const role = await OBR.player.getRole();
  if (role !== "GM") { $("player").hidden = false; return; }
  $("gm").hidden = false;

  render(readStatus());
  window.addEventListener("storage", (e) => { if (e.key === STATUS_STORAGE) render(readStatus()); });
  setInterval(() => render(readStatus()), 5000); // keeps "x s ago" fresh

  $("sync").onclick = () => OBR.broadcast.sendMessage(CHANNEL, { type: "sync-now", force: true }, { destination: "LOCAL" });

  await loadSettings();
  $("reset").onclick = () => fillSettings(DEFAULT_SETTINGS);
  $("saveSettings").onclick = async () => {
    const keys = {};
    for (const { field } of FIELDS) keys[field] = $(`k-${field}`).value.trim().toUpperCase() || DEFAULT_SETTINGS.keys[field];
    await OBR.room.setMetadata({ [SETTINGS_KEY]: { intervalSec: clampInterval($("interval").value), keys } });
    await OBR.broadcast.sendMessage(CHANNEL, { type: "sync-now", force: true }, { destination: "LOCAL" });
    OBR.notification.show("Settings saved.", "SUCCESS");
    await loadSettings();
  };

  const meta = await OBR.room.getMetadata();
  const system = meta["com.battle-system.forge/SystemName"];
  $("system").textContent = system ? `Forge system loaded in this room: ${system}` : "Forge's room settings weren't found. Is Forge! enabled in this room?";
});

async function loadSettings() { fillSettings(await getSettings()); }
function fillSettings(s) {
  $("interval").value = s.intervalSec;
  for (const { field } of FIELDS) $(`k-${field}`).value = s.keys[field];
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
  $("tokens").innerHTML = `
    <table>
      <tr><th>Token</th><th>Character</th><th>HP</th><th>AC</th></tr>
      ${rows.map((r) => {
        const l = r.last;
        const hp = l ? `${l.hp}/${l.maxHp}${l.tempHp ? ` +${l.tempHp}` : ""}` : "–";
        const ac = l ? `${l.ac}${r.acOverride != null ? "*" : ""}` : "–";
        const err = r.error ? `<div class="err">${escapeHtml(r.error.message ?? r.error.code)}</div>` : "";
        const title = r.acParts ? ` title="AC from: ${escapeHtml(r.acParts.join(", "))}"` : "";
        return `<tr><td>${escapeHtml(r.token)}</td><td>${escapeHtml(r.name ?? `#${r.ddbId}`)}${err}</td><td class="num">${hp}</td><td class="num"${title}>${ac}</td></tr>`;
      }).join("")}
    </table>
    ${rows.some((r) => r.acOverride != null) ? `<p class="small">* AC override set on that token.</p>` : ""}`;
}
