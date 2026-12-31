import { protocolFail } from "./errors.mjs";
import { compareUnicode, requireSafePackName, requireSafePathSegment } from "./path-segment.mjs";

const DAY = 86_400_000;
const fields = {
  event: new Set(["type", "package", "name", "time"]),
  month: new Set(["type", "package", "name", "month", "count"]),
};

function validate(record) {
  const type = record?.type;
  if (type !== "event" && type !== "month") protocolFail("usage type must be event or month");
  if (Object.keys(record).some((key) => !fields[type].has(key))) protocolFail("usage contains unknown fields");
  requireSafePackName(record.package, "usage package");
  requireSafePathSegment(record.name, "usage name");
  const number = type === "event" ? record.time : record.count;
  if (!Number.isSafeInteger(number) || number <= 0) protocolFail("usage time/count must be a positive integer");
  if (type === "month" && (typeof record.month !== "string" || !/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(record.month))) {
    protocolFail("usage month must be YYYY-MM");
  }
}

function byIdentity(a, b) {
  return compareUnicode(a.package, b.package) || compareUnicode(a.name, b.name);
}

// Deduplicate before rollup: two identical old events still represent just one use.
function mergeUsage(records, now) {
  const events = new Map();
  const months = new Map();
  function addMonth(record, month, count) {
    const key = `${month}\0${record.package}\0${record.name}`;
    const previous = months.get(key);
    if (previous) {
      previous.count += count;
      if (!Number.isSafeInteger(previous.count)) protocolFail("usage monthly count overflow");
    } else months.set(key, { type: "month", package: record.package, name: record.name, month, count });
  }
  for (const record of records) {
    validate(record);
    if (record.type === "month") addMonth(record, record.month, record.count);
    else events.set(`${record.time}\0${record.package}\0${record.name}`, record);
  }
  const cutoff = now === undefined ? 0 : now - 30 * DAY;
  const details = [];
  for (const record of events.values()) {
    if (record.time < cutoff) addMonth(record, new Date(record.time).toISOString().slice(0, 7), 1);
    else details.push({ type: "event", package: record.package, name: record.name, time: record.time });
  }
  const result = [...months.values()].sort((a, b) => compareUnicode(a.month, b.month) || byIdentity(a, b));
  return result.concat(details.sort((a, b) => a.time - b.time || byIdentity(a, b)));
}

export function parseUsageJsonl(content) {
  if (content.startsWith("\uFEFF")) protocolFail("usage must not contain a UTF-8 BOM");
  const records = [];
  content.split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    try {
      records.push(JSON.parse(line));
    } catch (cause) {
      protocolFail(`usage line ${index + 1} is not valid JSON`, { cause });
    }
  });
  return mergeUsage(records);
}

// Only supply now for writes belonging to this device, never for another device's history.
export function serializeUsageJsonl(records, now) {
  return mergeUsage(records, now).map((record) => `${JSON.stringify(record)}\n`).join("");
}

function weight(now, time) {
  const days = Math.max(0, now - time) / DAY;
  return 2 ** (-days / 7) + 0.5 * 2 ** (-days / 90);
}

export function rankUsage(packs, records, limit, now = Date.now()) {
  const scores = new Map();
  // All devices share one anchored burst window per image, not one window per file.
  for (const record of [...records].sort((a, b) => (a.time ?? 0) - (b.time ?? 0))) {
    const key = `${record.package}\0${record.name}`;
    let entry = scores.get(key);
    if (!entry) {
      entry = { score: 0, latest: 0, start: -Infinity, burst: 0 };
      scores.set(key, entry);
    }
    const time = record.time ?? Date.parse(`${record.month}-15T12:00:00Z`);
    entry.latest = Math.max(entry.latest, time);
    let count = record.count;
    if (record.type === "event") {
      if (time - entry.start > 300_000) {
        entry.start = time;
        entry.burst = 1;
        count = 1;
      } else if (entry.burst < 3) {
        entry.burst++;
        count = 0.25;
      } else continue;
    }
    entry.score += count * weight(now, time);
  }
  const ordered = new Map();
  const frequent = [];
  for (const pack of packs) {
    const score = (item) => scores.get(`${pack.name}\0${item.name}`);
    let hasScore = false;
    for (const item of pack.items) {
      const entry = score(item);
      if (!(entry?.score > 0)) continue;
      hasScore = true;
      if (limit) frequent.push({ ...item, package: pack.name, score: entry.score, latest: entry.latest });
    }
    if (hasScore) ordered.set(pack.name, [...pack.items].sort((a, b) => (score(b)?.score ?? 0) - (score(a)?.score ?? 0)));
  }
  frequent.sort((a, b) => b.score - a.score || b.latest - a.latest || byIdentity(a, b));
  return { ordered, frequent: frequent.slice(0, limit) };
}
