import { protocolFail } from "./errors.mjs";

const INT64_MAX = 9223372036854775807n;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function parseNonNegativeInt64Token(token, field = "time") {
  if (typeof token !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(token)) {
    protocolFail(`${field} must be a non-negative integer`);
  }
  const value = BigInt(token);
  if (value > INT64_MAX) protocolFail(`${field} is outside int64 range`);
  return value <= MAX_SAFE_BIGINT ? Number(value) : value;
}
export function normalizeNonNegativeInt64(value, field = "time") {
  if (typeof value === "bigint") {
    if (value < 0n || value > INT64_MAX) protocolFail(`${field} is outside int64 range`);
    return value;
  }
  if (!Number.isSafeInteger(value) || value < 0) protocolFail(`${field} must be a non-negative integer`);
  return value;
}

export function int64ToString(value, field = "time") {
  return String(normalizeNonNegativeInt64(value, field));
}

export function compareInt64(left, right) {
  const a = typeof left === "bigint" ? left : BigInt(left);
  const b = typeof right === "bigint" ? right : BigInt(right);
  return a < b ? -1 : a > b ? 1 : 0;
}
