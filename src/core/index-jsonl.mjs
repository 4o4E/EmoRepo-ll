import { protocolFail } from "./errors.mjs";
import { parseIndexLines } from "./index-lines.mjs";
import { requireSafePathSegment } from "./path-segment.mjs";
import { int64ToString, normalizeNonNegativeInt64, parseNonNegativeInt64Token } from "./time.mjs";

export const supportedExtensions = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const fields = new Set(["name", "md5", "ext", "time", "icon", "label"]);
const md5Pattern = /^[0-9a-f]{32}$/u;

export function normalizeLabel(value) {
  if (typeof value !== "string" || /[\p{Cc}\u2028\u2029]/u.test(value)) {
    protocolFail("label 必须是单行文本，不能包含控制字符");
  }
  const label = value.trim();
  if ([...label].length > 64) protocolFail("label 最多 64 个字符");
  return label;
}

function validateRecord(record, location) {
  if (!record || typeof record !== "object" || Array.isArray(record)) protocolFail(`${location} must be a JSON object`);
  const unknown = Object.keys(record).filter((field) => !fields.has(field));
  if (unknown.length) protocolFail(`${location} has unknown fields: ${unknown.sort().join(", ")}`);
  const name = requireSafePathSegment(record.name, `${location} name`);
  if (typeof record.md5 !== "string" || !md5Pattern.test(record.md5)) {
    protocolFail(`${location} md5 must contain 32 lowercase hexadecimal characters`);
  }
  if (typeof record.ext !== "string" || !supportedExtensions.has(record.ext)) {
    protocolFail(`${location} ext is not supported: ${record.ext}`);
  }
  if (!name.toLowerCase().endsWith(`.${record.ext}`)) protocolFail(`${location} name extension does not match ext`);
  const time = normalizeNonNegativeInt64(record.time, `${location} time`);
  if (Object.hasOwn(record, "icon") && record.icon !== true) protocolFail(`${location} icon must be true or omitted`);
  const label = Object.hasOwn(record, "label") ? normalizeLabel(record.label) : "";
  return { name, md5: record.md5, ext: record.ext, time, ...(record.icon === true ? { icon: true } : {}), ...(label ? { label } : {}) };
}
export function validateEmoticonIndex(records) {
  if (!Array.isArray(records)) protocolFail("index records must be an array");
  const result = records.map((record, index) => validateRecord(record, `record ${index + 1}`));
  const md5Values = new Set();
  let icons = 0;
  for (const record of result) {
    if (md5Values.has(record.md5)) protocolFail(`index.jsonl contains duplicate md5: ${record.md5}`);
    md5Values.add(record.md5);
    if (record.icon) icons++;
  }
  if (icons > 1) protocolFail("index.jsonl contains more than one explicit icon");
  return result;
}

function extractTimeToken(line, lineNumber) {
  const match = line.match(/(?:^|[,{]\s*)"time"\s*:\s*(-?(?:0|[1-9][0-9]*))(?=\s*[,}])/u);
  if (!match) protocolFail(`index.jsonl line ${lineNumber} time must be an integer`);
  return parseNonNegativeInt64Token(match[1], `index.jsonl line ${lineNumber} time`);
}

export function parseIndexJsonl(content, onLegacy) {
  const records = parseIndexLines(content, "md5", (value, location, line, number) => {
    value.time = extractTimeToken(line, number);
    return value;
  }, onLegacy);
  return validateEmoticonIndex(records);
}

function serializeRecord(record) {
  const icon = record.icon === true ? `,"icon":true` : "";
  const label = record.label ? `,"label":${JSON.stringify(record.label)}` : "";
  return `{"name":${JSON.stringify(record.name)},"md5":${JSON.stringify(record.md5)},"ext":${JSON.stringify(record.ext)},"time":${int64ToString(record.time)}${icon}${label}}`;
}

export function serializeIndexJsonl(records) {
  const validated = validateEmoticonIndex(records);
  if (!validated.length) return "";
  return `${validated.map(serializeRecord).join("\n")}\n`;
}
