import OBR from "./obr-sdk.js";

export const NS = "rodeo.ddb-forge-bridge";
export const LINK_KEY = `${NS}/link`;          // on a token: { ddbId, acOverride, last, name, syncedAt }
export const SETTINGS_KEY = `${NS}/settings`;  // on the room: { intervalSec, keys: {...} }
export const CHANNEL = `${NS}/events`;         // local broadcast between our own frames
export const STATUS_STORAGE = "ddb-forge-bridge:status";

export const FORGE_NS = "com.battle-system.forge/";
// Forge's default D&D 5e system. A custom Forge system can use other codes:
// change them in the extension panel (Settings → Forge field codes).
export const DEFAULT_SETTINGS = {
  intervalSec: 10,
  keys: { hp: "Z005", maxHp: "Z006", tempHp: "Z042", ac: "Z007" },
};

export const FIELDS = [
  { field: "hp", label: "Current HP" },
  { field: "maxHp", label: "Max HP" },
  { field: "tempHp", label: "Temp HP" },
  { field: "ac", label: "AC" },
];

export async function getSettings() {
  const meta = await OBR.room.getMetadata();
  const s = meta[SETTINGS_KEY] ?? {};
  return {
    intervalSec: clampInterval(s.intervalSec ?? DEFAULT_SETTINGS.intervalSec),
    keys: { ...DEFAULT_SETTINGS.keys, ...(s.keys ?? {}) },
  };
}

export const clampInterval = (n) => Math.min(120, Math.max(5, Math.round(Number(n) || DEFAULT_SETTINGS.intervalSec)));

/** Accepts a character URL (dndbeyond.com/characters/123456789/...) or a bare id. */
export function parseCharacterId(text) {
  const s = String(text ?? "").trim();
  const m = s.match(/characters\/(\d+)/) ?? s.match(/^(\d{4,})$/);
  return m ? Number(m[1]) : null;
}

export const sheetUrl = (id) => `https://www.dndbeyond.com/characters/${id}`;
export const asset = (path) => new URL(path, location.href).href;

export function readStatus() {
  try { return JSON.parse(localStorage.getItem(STATUS_STORAGE) ?? "null"); } catch { return null; }
}
export function writeStatus(status) {
  try { localStorage.setItem(STATUS_STORAGE, JSON.stringify(status)); } catch { /* storage blocked: panel just won't update */ }
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}
