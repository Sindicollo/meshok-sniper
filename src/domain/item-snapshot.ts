export interface ItemSnapshot {
  itemId: string;
  title: string | null;
  endTime: Date | null;
  currentPriceCents: number | null;
  bidsCount: number | null;
  antiSniper: boolean | null;
  strikePriceCents: number | null;
  /** Откуда получены данные: seller-api | json-api | page | dom */
  source: string;
}

export interface ItemProvider {
  readonly name: string;
  fetch(url: string, itemId: string): Promise<ItemSnapshot>;
}

export function emptySnapshot(itemId: string, source: string): ItemSnapshot {
  return {
    itemId,
    title: null,
    endTime: null,
    currentPriceCents: null,
    bidsCount: null,
    antiSniper: null,
    strikePriceCents: null,
    source,
  };
}

export function hasUsefulData(snapshot: ItemSnapshot): boolean {
  return snapshot.endTime !== null || snapshot.currentPriceCents !== null;
}
