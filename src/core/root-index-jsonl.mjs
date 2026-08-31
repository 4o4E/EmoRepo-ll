import { protocolFail } from "./errors.mjs";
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

export function parseRootIndexJsonl(content) {
  if (content.startsWith("\uFEFF")) protocolFail("root index.jsonl must not contain a UTF-8 BOM");
  const records = [];
  content.split("\n").forEach((rawLine, index) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim()) return;
    let value;
    try {
      value = JSON.parse(line);
    } catch (error) {
      protocolFail(`root index.jsonl line ${index + 1} is not valid JSON`, { cause: error });
    }
    records.push(validateRecord(value, `root index.jsonl line ${index + 1}`));
  });
  return validateRootIndex(records);
}

export function serializeRootIndexJsonl(records) {
  const validated = validateRootIndex(records);
  if (!validated.length) return "";
  return `${validated.map((record) => JSON.stringify(record)).join("\n")}\n`;
}
