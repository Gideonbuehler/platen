/** A menu's choices in cards: the ordinary ones first, then the ones that delete or remove, apart. */
export function menuGroups<T extends { destructive?: boolean }>(items: readonly T[]): T[][] {
  const plain = items.filter((item) => !item.destructive);
  const destructive = items.filter((item) => item.destructive);
  return [plain, destructive].filter((group) => group.length > 0);
}
