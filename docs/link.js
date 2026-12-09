import OBR from "./lib/obr-sdk.js";
import * as bridge from "./lib/bridge.js";
import { LINK_KEY, CHANNEL, FIELDS, parseCharacterId, escapeHtml, summaryLines } from "./lib/common.js";
import { followTheme } from "./lib/theme.js";

const POPOVER = "rodeo.ddb-forge-bridge/link";
const $ = (id) => document.getElementById(id);
const itemId = new URLSearchParams(location.search).get("itemId");

OBR.onReady(async () => {
  followTheme();
  const [item] = await OBR.scene.items.getItems([itemId]);
  if (!item) { $("msg").textContent = "That token is no longer in the scene."; return; }
  const link = item.metadata[LINK_KEY];
  const tokenName = item.text?.plainText || item.name;
  $("title").textContent = `${link ? "D&D Beyond link" : "Link D&D Beyond"}: ${tokenName}`;
  if (link) {
    $("ddb").value = `https://www.dndbeyond.com/characters/${link.ddbId}`;
    if (Number.isFinite(link.acOverride)) $("acOverride").value = link.acOverride;
    $("unlink").hidden = false;
    $("save").textContent = "Save";
    check();
  }

  $("check").onclick = check;
  $("ddb").addEventListener("keydown", (e) => { if (e.key === "Enter") check(); });

  $("save").onclick = async () => {
    const ddbId = parseCharacterId($("ddb").value);
    if (!ddbId) { $("msg").textContent = "Paste the character's D&D Beyond link (it contains /characters/ and a number)."; return; }
    const raw = $("acOverride").value.trim();
    const acOverride = raw === "" ? null : Number(raw);
    await OBR.scene.items.updateItems([itemId], ([d]) => {
      const prev = d.metadata[LINK_KEY];
      // Same character: keep its sync history. A different character starts fresh.
      d.metadata[LINK_KEY] = prev?.ddbId === ddbId ? { ...prev, acOverride } : { ddbId, acOverride };
    });
    await OBR.broadcast.sendMessage(CHANNEL, { type: "sync-now", force: true }, { destination: "LOCAL" });
    OBR.notification.show(`${tokenName} linked. Forge will update within a few seconds.`, "SUCCESS");
    OBR.popover.close(POPOVER);
  };

  $("unlink").onclick = async () => {
    await OBR.scene.items.updateItems([itemId], ([d]) => { delete d.metadata[LINK_KEY]; });
    OBR.notification.show(`${tokenName} unlinked. Its Forge values stay as they are.`, "INFO");
    OBR.popover.close(POPOVER);
  };
});

async function check() {
  const out = $("preview");
  $("msg").textContent = "";
  const ddbId = parseCharacterId($("ddb").value);
  if (!ddbId) { out.innerHTML = ""; $("msg").textContent = "That doesn't look like a D&D Beyond character link."; return; }
  out.innerHTML = `<p class="small">Checking D&amp;D Beyond…</p>`;
  try {
    const { results } = await bridge.poll([ddbId], { force: true });
    const s = results?.[ddbId];
    if (!s || s.error) { out.innerHTML = `<p class="err">${escapeHtml(s?.error?.message ?? "Couldn't read that character.")}</p>`; return; }
    out.innerHTML = `
      <div class="card">
        <div><b>${escapeHtml(s.name)}</b></div>
        <div class="stats" style="margin-top:6px">
          <span>HP <b>${s.hp}</b>/${s.maxHp}</span>
          <span>Temp <b>${s.tempHp}</b></span>
          <span>AC <b>${s.ac}</b></span>
        </div>
        <div class="small" style="margin-top:6px">AC from: ${escapeHtml(s.acParts.join(", "))}</div>
        ${summaryLines(Object.fromEntries(FIELDS.map((f) => [f.field, f.from(s, {})])))
          .map((t) => `<div class="small" style="margin-top:4px">${escapeHtml(t)}</div>`).join("")}
      </div>`;
  } catch (e) {
    out.innerHTML = `<p class="err">${escapeHtml(e.message)}</p>`;
  }
}
