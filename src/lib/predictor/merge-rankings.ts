export function mergeRankings<T>(
  base: readonly T[],
  alternate: readonly T[],
  universe: readonly T[],
  alternateWeight: 0.25 | 0.75,
): T[] {
  const baseRanks = new Map(base.map((value, rank) => [value, rank]));
  const alternateRanks = new Map(alternate.map((value, rank) => [value, rank]));
  const score = (value: T) => (1 - alternateWeight) * (baseRanks.get(value) ?? base.length)
    + alternateWeight * (alternateRanks.get(value) ?? alternate.length);
  return [...universe].sort((a, b) => score(a) - score(b));
}
