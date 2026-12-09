import OBR from "./obr-sdk.js";

export const NS = "rodeo.ddb-forge-bridge";
export const LINK_KEY = `${NS}/link`;          // on a token: { ddbId, acOverride, last, name, syncedAt }
export const SETTINGS_KEY = `${NS}/settings`;  // on the room: { intervalSec, keys: {...} }
export const CHANNEL = `${NS}/events`;         // local broadcast between our own frames
export const STATUS_STORAGE = "ddb-forge-bridge:status";
export const GAMELOG_STORAGE = "ddb-forge-bridge:gamelog";
export const FORGE_INIT = "com.battle-system.forge/init"; // Forge's initiative value; 0 means "not rolled"

export const FORGE_NS = "com.battle-system.forge/";

const ABIL = [["str", "strength", "STR"], ["dex", "dexterity", "DEX"], ["con", "constitution", "CON"], ["int", "intelligence", "INT"], ["wis", "wisdom", "WIS"], ["cha", "charisma", "CHA"]];

/**
 * Everything the bridge can write, grouped so each group can be switched on or off.
 * `code` is the field's BID in Forge's default D&D 5e system; a custom Forge system can
 * use other codes (changed in the panel under Settings → Forge field codes).
 * `skipZero`: don't add a 0 to a token that doesn't have the field yet (e.g. no fly speed).
 */
export const FIELD_GROUPS = [
  { group: "basics", label: "HP, temp HP & AC", always: true, fields: [
    { field: "hp", label: "HP", code: "Z005", from: (s) => s.hp },
    { field: "maxHp", label: "Max HP", code: "Z006", from: (s) => s.maxHp },
    { field: "tempHp", label: "Temp HP", code: "Z042", from: (s) => s.tempHp },
    { field: "ac", label: "AC", code: "Z007", from: (s, link) => (Number.isFinite(link.acOverride) ? link.acOverride : s.ac) },
  ] },
  { group: "abilities", label: "Ability scores", fields: ABIL.map(([k, name, label], i) => (
    { field: k, label, code: `Z0${17 + i}`, from: (s) => s.abilities?.[name] }
  )) },
  { group: "level", label: "Level & proficiency bonus", fields: [
    { field: "level", label: "Level", code: "Z001", from: (s) => s.level },
    { field: "proficiency", label: "Prof.", code: "Z029", from: (s) => s.proficiency },
  ] },
  { group: "saves", label: "Saving throws", fields: ABIL.map(([k, name, label], i) => (
    { field: `save_${k}`, label: `${label} save`, code: `Z0${23 + i}`, from: (s) => s.saves?.[name] }
  )) },
  { group: "speed", label: "Speeds", fields: [
    { field: "walk", label: "Walk", code: "Z008", from: (s) => s.speeds?.walk },
    { field: "swim", label: "Swim", code: "Z009", from: (s) => s.speeds?.swim, skipZero: true },
    { field: "burrow", label: "Burrow", code: "Z010", from: (s) => s.speeds?.burrow, skipZero: true },
    { field: "climb", label: "Climb", code: "Z011", from: (s) => s.speeds?.climb, skipZero: true },
    { field: "fly", label: "Fly", code: "Z012", from: (s) => s.speeds?.fly, skipZero: true },
  ] },
  { group: "senses", label: "Senses & passive Perception", fields: [
    { field: "senses", label: "Senses", code: "Z013", from: (s) => s.senses },
  ] },
];
export const FIELDS = FIELD_GROUPS.flatMap((g) => g.fields.map((f) => ({ ...f, group: g.group })));

/** Switches that aren't sheet fields. */
export const EXTRA_GROUPS = [
  { group: "initiative", label: "Initiative rolls (from D&D Beyond's Game Log)" },
];

export const DEFAULT_SETTINGS = {
  intervalSec: 10,
  keys: Object.fromEntries(FIELDS.map((f) => [f.field, f.code])),
  groups: Object.fromEntries([...FIELD_GROUPS, ...EXTRA_GROUPS].map((g) => [g.group, true])),
};

export async function getSettings() {
  const meta = await OBR.room.getMetadata();
  const s = meta[SETTINGS_KEY] ?? {};
  return {
    intervalSec: clampInterval(s.intervalSec ?? DEFAULT_SETTINGS.intervalSec),
    keys: { ...DEFAULT_SETTINGS.keys, ...(s.keys ?? {}) },
    groups: { ...DEFAULT_SETTINGS.groups, ...(s.groups ?? {}), basics: true },
  };
}

const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
/** Short human summary lines of a synced character, for the panel and link window. */
export function summaryLines(v) {
  if (!v) return [];
  const lines = [];
  if (v.str !== undefined) lines.push(ABIL.map(([k, , l]) => `${l} ${v[k]}`).join(" · "));
  if (v.save_str !== undefined) lines.push(`Saves ${ABIL.map(([k, , l]) => `${l} ${signed(v[`save_${k}`])}`).join(" ")}`);
  const bits = [];
  if (v.level !== undefined) bits.push(`Level ${v.level}`, `Prof ${signed(v.proficiency)}`);
  if (v.walk !== undefined) {
    const extra = ["swim", "burrow", "climb", "fly"].filter((k) => v[k]).map((k) => `${k} ${v[k]}`);
    bits.push(`Speed ${v.walk} ft.${extra.length ? ` (${extra.join(", ")})` : ""}`);
  }
  if (bits.length) lines.push(bits.join(" · "));
  if (v.senses) lines.push(v.senses);
  return lines;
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
export function writeStatus(status, key = STATUS_STORAGE) {
  try { localStorage.setItem(key, JSON.stringify(status)); } catch { /* storage blocked: panel just won't update */ }
}
export function readGameLogStatus() {
  try { return JSON.parse(localStorage.getItem(GAMELOG_STORAGE) ?? "null"); } catch { return null; }
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}
