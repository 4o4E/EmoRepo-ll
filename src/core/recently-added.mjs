import { compareUnicode } from "./path-segment.mjs";
import { compareInt64 } from "./time.mjs";

function itemIdentity(packageName, name) {
  return `${packageName}\u0000${name}`;
}

function compareRecentlyAdded(left, right) {
  return -compareInt64(left.time, right.time) || compareUnicode(left.package, right.package) || compareUnicode(left.name, right.name);
}

export function selectRecentlyAddedItems(snapshot, maximum = 20) {
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw new TypeError("recently added maximum must be a non-negative integer");
  if (maximum === 0) return [];
  const recentlyUsed = new Set((snapshot?.recent?.items || []).map((item) => itemIdentity(item.package, item.name)));
  return (snapshot?.packs || [])
    .flatMap((pack) => pack.items.map((item) => ({ ...item, package: pack.name })))
    .filter((item) => !recentlyUsed.has(itemIdentity(item.package, item.name)))
    .sort(compareRecentlyAdded)
    .slice(0, maximum);
}
