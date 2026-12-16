// Moving one item up or down in an ordered list (courses in an academy, modules in a course). Pure: it takes the ids in their
// current order and returns the ids in the new order, or null when the item can't move (already first/last, or not found).
//
// `group` limits which neighbours count: on the Courses page courses are shown in groups by type, so "move up" swaps a
// course with the previous course OF THE SAME TYPE (the full academy-wide order keeps every other course where it was).
export type MoveDirection = "up" | "down";

export function parseDirection(v: unknown): MoveDirection | null {
  return v === "up" || v === "down" ? v : null;
}

export function moveWithin(order: string[], group: string[], id: string, dir: MoveDirection): string[] | null {
  const inGroup = order.filter((x) => group.includes(x));
  const at = inGroup.indexOf(id);
  if (at === -1) return null;
  const neighbour = inGroup[dir === "up" ? at - 1 : at + 1];
  if (!neighbour) return null;
  const next = order.slice();
  const a = next.indexOf(id);
  const b = next.indexOf(neighbour);
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
