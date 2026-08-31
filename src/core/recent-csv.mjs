import { protocolFail } from "./errors.mjs";
import { compareUnicode, requireSafePathSegment } from "./path-segment.mjs";
import { compareInt64, int64ToString, normalizeNonNegativeInt64, parseNonNegativeInt64Token } from "./time.mjs";

const header = ["package", "name", "time"];

function validateRecord(record, location = "recent record") {
  return {
    package: requireSafePathSegment(record?.package, `${location} package`),
    name: requireSafePathSegment(record?.name, `${location} name`),
    time: normalizeNonNegativeInt64(record?.time, `${location} time`),
  };
}
export function mergeRecentRecords(records) {
  const merged = new Map();
  records.forEach((record, index) => {
    const value = validateRecord(record, `recent record ${index + 1}`);
    const key = `${value.package}\0${value.name}`;
    const current = merged.get(key);
    if (!current || compareInt64(value.time, current.time) > 0) merged.set(key, value);
  });
  return [...merged.values()].sort(
    (left, right) =>
      -compareInt64(left.time, right.time) || compareUnicode(left.package, right.package) || compareUnicode(left.name, right.name),
  );
}

export function parseRecentCsv(content) {
  if (content.startsWith("\uFEFF")) protocolFail("recent CSV must not contain a UTF-8 BOM");
  const rows = parseRows(content);
  if (!rows.length || rows[0].length !== 3 || rows[0].some((value, index) => value !== header[index])) {
    protocolFail("recent CSV must start with package,name,time");
  }
  return mergeRecentRecords(
    rows.slice(1).map((fields, index) => {
      const row = index + 2;
      if (fields.length !== 3) protocolFail(`recent CSV row ${row} must contain exactly 3 fields`);
      return {
        package: fields[0],
        name: fields[1],
        time: parseNonNegativeInt64Token(fields[2], `recent CSV row ${row} time`),
      };
    }),
  );
}

export function serializeRecentCsv(records) {
  const rows = [header, ...mergeRecentRecords(records).map((record) => [record.package, record.name, int64ToString(record.time)])];
  return `${rows.map((fields) => fields.map(encodeField).join(",")).join("\n")}\n`;
}

function encodeField(value) {
  const text = String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function parseRows(content) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let quoteClosed = false;
  const finishField = () => {
    row.push(field);
    field = "";
    quoteClosed = false;
  };
  const finishRow = () => {
    finishField();
    rows.push(row);
    row = [];
  };
  for (let index = 0; index < content.length; index++) {
    const character = content[index];
    if (inQuotes) {
      if (character === '"' && content[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        inQuotes = false;
        quoteClosed = true;
      } else {
        field += character;
      }
      continue;
    }
    if (quoteClosed && character !== "," && character !== "\r" && character !== "\n") {
      protocolFail("recent CSV has data after a closing quote");
    }
    if (character === '"') {
      if (field) protocolFail("recent CSV quote must start at the beginning of a field");
      inQuotes = true;
    } else if (character === ",") finishField();
    else if (character === "\n") finishRow();
    else if (character === "\r") {
      if (content[index + 1] === "\n") index++;
      finishRow();
    } else field += character;
  }
  if (inQuotes) protocolFail("recent CSV has an unterminated quoted field");
  if (field || row.length || quoteClosed) finishRow();
  return rows;
}
