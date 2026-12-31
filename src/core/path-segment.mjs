import { protocolFail } from "./errors.mjs";

export function requireSafePathSegment(value, field = "value") {
  if (typeof value !== "string" || value === "" || value === "." || value === "..") {
    protocolFail(`${field} must be a safe path segment`);
  }
  for (const character of value) {
    const code = character.codePointAt(0);
    if (character === "/" || character === "\\" || code === 0 || code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      protocolFail(`${field} must be a safe path segment`);
    }
  }
  return value;
}
export function isReservedPackName(value) {
  return value.startsWith(".") || /^(?:recent|__emorepo_recent|__emorepo_usage|__emorepo_version\.json|index\.jsonl)$/iu.test(value);
}

export function requireSafePackName(value, field = "pack name") {
  requireSafePathSegment(value, field);
  if (isReservedPackName(value)) {
    protocolFail(`表情包名称 ${value} 占用了协议保留路径，请先移走同名表情包`);
  }
  return value;
}

export function compareUnicode(left, right) {
  const a = Array.from(String(left), (character) => character.codePointAt(0));
  const b = Array.from(String(right), (character) => character.codePointAt(0));
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return a.length - b.length;
}
