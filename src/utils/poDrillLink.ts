// Deep-link helper for navigating from a PO's Paid value straight to the
// matching rows in Payment Register or Other Project Costs.

export type PoDrillTarget = 'comm_payments' | 'comm_costs';

export interface PoDrillFilter {
  poId: string;
  poNumber: string;
}

const storageKey = (target: PoDrillTarget): string => `fitout:poDrill:${target}`;

export function setPoDrillFilter(target: PoDrillTarget, filter: PoDrillFilter): void {
  try {
    sessionStorage.setItem(storageKey(target), JSON.stringify(filter));
  } catch {
    // sessionStorage unavailable — destination register still opens normally.
  }
}

export function readPoDrillFilter(target: PoDrillTarget): PoDrillFilter | null {
  try {
    const key = storageKey(target);
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const parsed = JSON.parse(raw) as Partial<PoDrillFilter>;
    if (!parsed || typeof parsed.poId !== 'string' || !parsed.poId.trim()) return null;
    return {
      poId: parsed.poId,
      poNumber: typeof parsed.poNumber === 'string' && parsed.poNumber.trim()
        ? parsed.poNumber
        : parsed.poId,
    };
  } catch {
    return null;
  }
}
