import { protocolFail } from "./errors.mjs";
import { compareUnicode } from "./path-segment.mjs";

export function parseIndexLines(content, key, validate, onLegacy) {
  if (content.startsWith("\uFEFF")) protocolFail("index.jsonl must not contain a UTF-8 BOM");
  const records = [];
  let legacy;
  content.split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    const location = `index.jsonl line ${index + 1}`;
    let value;
    try {
      value = JSON.parse(line);
    } catch (cause) {
      protocolFail(`${location} is not valid JSON`, { cause });
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) protocolFail(`${location} must be a JSON object`);
    const ordered = Object.hasOwn(value, "order");
    legacy ??= ordered;
    if (legacy !== ordered) protocolFail("index.jsonl 混用了带 order 和不带 order 的记录");
    if (ordered) {
      if (!Number.isSafeInteger(value.order)) protocolFail(`${location} order must be an integer`);
      const order = value.order;
      delete value.order;
      records.push({ order, record: validate(value, location, line, index + 1) });
    } else records.push(validate(value, location, line, index + 1));
  });
  if (!legacy) return records;
  records.sort((a, b) => a.order - b.order || compareUnicode(a.record[key], b.record[key]));
  const sorted = records.map(({ record }) => record);
  onLegacy?.(sorted);
  return sorted;
}
