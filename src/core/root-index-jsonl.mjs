import { protocolFail } from "./errors.mjs";
import { parseIndexLines } from "./index-lines.mjs";
import { requireSafePackName } from "./path-segment.mjs";

const fields = new Set(["name", "collapsed"]);

function validateRecord(record, location) {
  if (!record || typeof record !== "object" || Array.isArray(record)) protocolFail(`${location} must be a JSON object`);
  const unknown = Object.keys(record).filter((field) => !fields.has(field));
  if (unknown.length) protocolFail(`${location} has unknown fields: ${unknown.sort().join(", ")}`);
  const name = requireSafePackName(record.name, `${location} name`);
  if (Object.hasOwn(record, "collapsed") && record.collapsed !== true) {
    protocolFail(`${location} collapsed must be true or omitted`);
  }
  return { name, ...(record.collapsed === true ? { collapsed: true } : {}) };
}
export function validateRootIndex(records) {
  if (!Array.isArray(records)) protocolFail("root index records must be an array");
  const result = records.map((record, index) => validateRecord(record, `record ${index + 1}`));
  const names = new Set();
  for (const record of result) {
    if (names.has(record.name)) protocolFail(`root index.jsonl contains duplicate pack name: ${record.name}`);
    names.add(record.name);
  }
  return result;
}

export function parseRootIndexJsonl(content, onLegacy) {
  return validateRootIndex(parseIndexLines(content, "name", validateRecord, onLegacy));
}

export function serializeRootIndexJsonl(records) {
  const validated = validateRootIndex(records);
  if (!validated.length) return "";
  return `${validated.map((record) => JSON.stringify(record)).join("\n")}\n`;
}
