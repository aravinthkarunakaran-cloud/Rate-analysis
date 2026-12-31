import type {
  CommercialProject,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PettyCashEntry,
  PurchaseOrder,
} from '../types/index.ts';

export type CommercialDuplicateKind =
  | 'project'
  | 'po'
  | 'payment'
  | 'other_cost'
  | 'petty_cash';

export interface CommercialDuplicateItem {
  id: string;
  code: string;
  title: string;
  metaLine: string;
  amount: number;
  statusLabel: string;
  linkCount: number;
  score: number;
}

export interface CommercialDuplicateGroup {
  key: string;
  kind: CommercialDuplicateKind;
  matchType: 'exact' | 'near';
  label: string;
  reason: string;
  keepId: string;
  items: CommercialDuplicateItem[];
}

export interface CommercialDuplicateScanResult {
  projects: CommercialDuplicateGroup[];
  purchaseOrders: CommercialDuplicateGroup[];
  payments: CommercialDuplicateGroup[];
  otherCosts: CommercialDuplicateGroup[];
  pettyCash: CommercialDuplicateGroup[];
  nearMatches: CommercialDuplicateGroup[];
  exactGroupCount: number;
  exactExtraCount: number;
  nearGroupCount: number;
  nearExtraCount: number;
}

function norm(s: string | undefined | null): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cents(n: number | undefined | null): string {
  const num = Number(n);
  return Number.isFinite(num) ? String(Math.round(num * 100)) : '0';
}

function sortByScoreAndRecency(
  items: Array<CommercialDuplicateItem & { updatedAt?: string }>
): CommercialDuplicateItem[] {
  return [...items]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.linkCount !== a.linkCount) return b.linkCount - a.linkCount;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    })
    .map(({ updatedAt: _u, ...rest }) => {
      void _u;
      return rest;
    });
}

function unionFindGroups<T extends { id: string }>(
  records: T[],
  keyExtractors: Array<{ reason: string; key: (item: T) => string }>
): Array<{ key: string; reason: string; members: T[] }> {
  if (records.length < 2) return [];
  const parent = new Map<string, string>();
  const reasonsByRoot = new Map<string, Set<string>>();

  const find = (x: string): string => {
    let curr = x;
    while (parent.get(curr) !== curr) {
      curr = parent.get(curr)!;
    }
    let fix = x;
    while (parent.get(fix) !== curr) {
      const next = parent.get(fix)!;
      parent.set(fix, curr);
      fix = next;
    }
    return curr;
  };

  const union = (a: string, b: string, reason: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) {
      const rs = reasonsByRoot.get(ra) || new Set<string>();
      rs.add(reason);
      reasonsByRoot.set(ra, rs);
      return;
    }
    parent.set(rb, ra);
    const rs = reasonsByRoot.get(ra) || new Set<string>();
    const rbRs = reasonsByRoot.get(rb);
    if (rbRs) rbRs.forEach((x) => rs.add(x));
    rs.add(reason);
    reasonsByRoot.set(ra, rs);
    reasonsByRoot.delete(rb);
  };

  for (const r of records) {
    parent.set(r.id, r.id);
  }

  for (const extractor of keyExtractors) {
    const buckets = new Map<string, string[]>();
    for (const r of records) {
      const k = extractor.key(r);
      if (!k) continue;
      const list = buckets.get(k) || [];
      list.push(r.id);
      buckets.set(k, list);
    }
    for (const ids of buckets.values()) {
      if (ids.length < 2) continue;
      for (let i = 1; i < ids.length; i++) {
        union(ids[0], ids[i], extractor.reason);
      }
    }
  }

  const byId = new Map(records.map((r) => [r.id, r]));
  const clusters = new Map<string, T[]>();
  for (const r of records) {
    const root = find(r.id);
    const list = clusters.get(root) || [];
    list.push(r);
    clusters.set(root, list);
  }

  const out: Array<{ key: string; reason: string; members: T[] }> = [];
  for (const [root, members] of clusters.entries()) {
    if (members.length < 2) continue;
    const reason = Array.from(reasonsByRoot.get(root) || []).join(' & ');
    out.push({ key: root, reason, members });
  }
  return out;
}

export function scanCommercialDuplicates(data: {
  projects: CommercialProject[];
  purchaseOrders: PurchaseOrder[];
  payments: PaymentRecord[];
  otherCosts: OtherProjectCost[];
  pettyCashEntries: PettyCashEntry[];
  paymentRequests?: PaymentRequestRecord[];
}): CommercialDuplicateScanResult {
  const { projects, purchaseOrders, payments, otherCosts, pettyCashEntries } = data;
  const paymentRequests = data.paymentRequests || [];

  const projById = new Map(projects.map((p) => [p.id, p]));
  const poById = new Map(purchaseOrders.map((p) => [p.id, p]));

  // Count cross-links so recommended keeper always preserves linked records.
  const projLinkCount = new Map<string, number>();
  const bumpProj = (id?: string) => {
    if (!id) return;
    projLinkCount.set(id, (projLinkCount.get(id) || 0) + 1);
  };
  purchaseOrders.forEach((p) => bumpProj(p.projectId));
  payments.forEach((p) => bumpProj(p.projectId));
  otherCosts.forEach((c) => bumpProj(c.projectId));
  pettyCashEntries.forEach((e) => bumpProj(e.projectId));
  paymentRequests.forEach((r) => {
    bumpProj(r.projectId);
    (r.lines || []).forEach((l) => bumpProj(l.projectId));
  });

  const poLinkCount = new Map<string, number>();
  const bumpPo = (id?: string) => {
    if (!id) return;
    poLinkCount.set(id, (poLinkCount.get(id) || 0) + 1);
  };
  payments.forEach((p) => (p.allocations || []).forEach((a) => bumpPo(a.poId)));
  otherCosts.forEach((c) => bumpPo(c.linkedPoId));
  paymentRequests.forEach((r) => {
    (r.lines || []).forEach((l) => bumpPo(l.poId));
  });

  // 1. Projects
  const projGroups: CommercialDuplicateGroup[] = unionFindGroups(projects, [
    {
      reason: 'Same Project Code',
      key: (p) => norm(p.projectCode),
    },
    {
      reason: 'Same Project Name & Client',
      key: (p) => {
        const name = norm(p.projectName);
        const client = norm(p.clientName);
        if (!name || !client) return '';
        return `${name}|${client}`;
      },
    },
  ]).map((g) => {
    const items = sortByScoreAndRecency(
      g.members.map((p) => {
        const links = projLinkCount.get(p.id) || 0;
        const filled =
          (p.clientName ? 1 : 0) +
          (p.location ? 1 : 0) +
          (p.projectManager ? 1 : 0) +
          (p.awardedValue > 0 ? 2 : 0) +
          (p.targetBudget > 0 ? 1 : 0) +
          (p.remarks ? 1 : 0);
        return {
          id: p.id,
          code: p.projectCode,
          title: p.projectName || '(Unnamed project)',
          metaLine: [p.clientName, p.location, p.projectManager, `${links} linked record(s)`]
            .filter(Boolean)
            .join(' · '),
          amount: p.awardedValue,
          statusLabel: p.status,
          linkCount: links,
          score: links * 100 + filled * 10 + (p.status === 'Active' ? 5 : 0),
          updatedAt: p.updatedAt,
        };
      })
    );
    return {
      key: `project:${g.key}`,
      kind: 'project',
      matchType: 'exact',
      label: items[0].title,
      reason: g.reason,
      keepId: items[0].id,
      items,
    };
  });

  // 2. Purchase Orders
  const poGroups: CommercialDuplicateGroup[] = unionFindGroups(purchaseOrders, [
    {
      reason: 'Same PO Number & Project',
      key: (p) => (norm(p.poNumber) ? `${norm(p.poNumber)}|${p.projectId}` : ''),
    },
    {
      reason: 'Same Date, Project, Vendor, Amount & Description',
      key: (p) => {
        const vendor = norm(p.vendorName);
        if (!vendor || !p.poDate) return '';
        return `${p.poDate}|${p.projectId}|${vendor}|${cents(p.valueBeforeGst)}|${norm(p.description).slice(0, 80)}`;
      },
    },
  ]).map((g) => {
    const items = sortByScoreAndRecency(
      g.members.map((p) => {
        const links = poLinkCount.get(p.id) || 0;
        const projLabel = projById.get(p.projectId)?.projectCode || '';
        const statusScore =
          p.status === 'Fully Paid'
            ? 50
            : p.status === 'Partially Paid'
              ? 40
              : p.status === 'Open'
                ? 30
                : p.status === 'Closed'
                  ? 20
                  : 0; // Cancelled lowest
        const filled = (p.description ? 1 : 0) + (p.remarks ? 1 : 0) + (p.valueBeforeGst > 0 ? 2 : 0);
        return {
          id: p.id,
          code: p.poNumber,
          title: p.vendorName,
          metaLine: [p.poDate, projLabel, p.description, `${links} linked`]
            .filter(Boolean)
            .join(' · '),
          amount: p.totalValueInclGst || p.valueBeforeGst,
          statusLabel: p.status,
          linkCount: links,
          score: links * 100 + statusScore + filled,
          updatedAt: p.updatedAt,
        };
      })
    );
    return {
      key: `po:${g.key}`,
      kind: 'po',
      matchType: 'exact',
      label: `${items[0].title} (${items[0].code})`,
      reason: g.reason,
      keepId: items[0].id,
      items,
    };
  });

  // 3. Payments
  const paymentGroups: CommercialDuplicateGroup[] = unionFindGroups(payments, [
    {
      reason: 'Same Payment Ref',
      key: (p) => norm(p.paymentRef),
    },
    {
      reason: 'Same UTR, Amount, Vendor, Date, Project & PO Allocation',
      key: (p) => {
        const tx = norm(p.transactionRef);
        if (!tx) return '';
        const allocs = (p.allocations || []).map((a) => a.poId).sort().join(',');
        return `${tx}|${cents(p.amount)}|${norm(p.vendorName)}|${p.paymentDate}|${p.projectId}|${allocs}`;
      },
    },
  ]).map((g) => {
    const items = sortByScoreAndRecency(
      g.members.map((p) => {
        const allocCount = (p.allocations || []).length;
        const projLabel = projById.get(p.projectId)?.projectCode || '';
        const statusScore = p.status === 'Posted' ? 50 : p.status === 'Draft' ? 20 : 10;
        const poNames = (p.allocations || [])
          .map((a) => poById.get(a.poId)?.poNumber)
          .filter(Boolean)
          .join(', ');
        return {
          id: p.id,
          code: p.paymentRef,
          title: p.vendorName,
          metaLine: [
            p.paymentDate,
            projLabel,
            p.transactionRef ? `Ref: ${p.transactionRef}` : '',
            poNames ? `PO: ${poNames}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          amount: p.amount,
          statusLabel: p.status,
          linkCount: allocCount,
          score: allocCount * 50 + statusScore + (p.transactionRef ? 15 : 0) + (p.description ? 5 : 0),
          updatedAt: p.updatedAt,
        };
      })
    );
    return {
      key: `payment:${g.key}`,
      kind: 'payment',
      matchType: 'exact',
      label: `${items[0].title} (${items[0].code})`,
      reason: g.reason,
      keepId: items[0].id,
      items,
    };
  });

  // 4. Other Project Costs (exact duplicates)
  const exactCostGroups: CommercialDuplicateGroup[] = unionFindGroups(otherCosts, [
    {
      reason: 'Same Cost Ref',
      key: (c) => norm(c.costRef),
    },
    {
      reason: 'Same Date, Project, Paid By, Amount & Description',
      key: (c) => {
        const desc = norm(c.description);
        if (!c.costDate || !desc) return '';
        return `${c.costDate}|${c.projectId}|${norm(c.paidBy)}|${norm(c.vendorName)}|${c.category}|${cents(c.totalAmount)}|${desc}`;
      },
    },
  ]).map((g) => {
    const items = sortByScoreAndRecency(
      g.members.map((c) => {
        const projLabel = projById.get(c.projectId)?.projectCode || '';
        const hasPo = c.linkedPoId ? 1 : 0;
        const filled = (c.vendorName ? 1 : 0) + (c.paidBy ? 1 : 0) + (c.remarks ? 1 : 0);
        return {
          id: c.id,
          code: c.costRef,
          title: c.description.replace(/\n+/g, ' '),
          metaLine: [c.costDate, projLabel, c.paidBy ? `Paid by ${c.paidBy}` : '', c.vendorName]
            .filter(Boolean)
            .join(' · '),
          amount: c.totalAmount,
          statusLabel: c.category,
          linkCount: hasPo,
          score: hasPo * 50 + filled * 10,
          updatedAt: c.updatedAt,
        };
      })
    );
    return {
      key: `cost:${g.key}`,
      kind: 'other_cost',
      matchType: 'exact',
      label: items[0].title.slice(0, 64),
      reason: g.reason,
      keepId: items[0].id,
      items,
    };
  });

  // 5. Petty Cash Ledger (exact duplicates)
  const pettyGroups: CommercialDuplicateGroup[] = unionFindGroups(pettyCashEntries, [
    {
      reason: 'Same Entry Ref',
      key: (e) => norm(e.entryRef),
    },
    {
      reason: 'Same Date, Holder, Type, Amount & Description',
      key: (e) => {
        if (!e.entryDate || !norm(e.holderName)) return '';
        return `${e.entryDate}|${norm(e.holderName)}|${e.entryType}|${cents(e.amount)}|${norm(e.description)}`;
      },
    },
  ]).map((g) => {
    const items = sortByScoreAndRecency(
      g.members.map((e) => {
        const projLabel = e.projectId ? projById.get(e.projectId)?.projectCode || '' : '';
        const filled = (e.projectId ? 1 : 0) + (e.referenceRef ? 1 : 0) + (e.remarks ? 1 : 0);
        return {
          id: e.id,
          code: e.entryRef,
          title: `${e.holderName} · ${e.entryType}`,
          metaLine: [e.entryDate, projLabel, e.description, e.method].filter(Boolean).join(' · '),
          amount: e.amount,
          statusLabel: e.entryType,
          linkCount: e.projectId ? 1 : 0,
          score: filled * 10,
          updatedAt: e.updatedAt,
        };
      })
    );
    return {
      key: `petty:${g.key}`,
      kind: 'petty_cash',
      matchType: 'exact',
      label: items[0].title,
      reason: g.reason,
      keepId: items[0].id,
      items,
    };
  });

  // Near-match review candidates for Other Costs (same project + amount + description across different dates)
  const exactCostIds = new Set(exactCostGroups.flatMap((g) => g.items.map((i) => i.id)));
  const nearCandidates = otherCosts.filter((c) => !exactCostIds.has(c.id));
  const nearMatches: CommercialDuplicateGroup[] = unionFindGroups(nearCandidates, [
    {
      reason: 'Possible duplicate (same Project, Amount & Description on different dates)',
      key: (c) => {
        const desc = norm(c.description);
        if (!c.projectId || !desc || c.totalAmount <= 0) return '';
        return `${c.projectId}|${cents(c.totalAmount)}|${desc}`;
      },
    },
  ]).map((g) => {
    const items = sortByScoreAndRecency(
      g.members.map((c) => {
        const projLabel = projById.get(c.projectId)?.projectCode || '';
        return {
          id: c.id,
          code: c.costRef,
          title: c.description.replace(/\n+/g, ' '),
          metaLine: [c.costDate, projLabel, c.paidBy ? `Paid by ${c.paidBy}` : '', c.vendorName]
            .filter(Boolean)
            .join(' · '),
          amount: c.totalAmount,
          statusLabel: c.category,
          linkCount: c.linkedPoId ? 1 : 0,
          score: (c.linkedPoId ? 50 : 0) + (c.vendorName ? 10 : 0),
          updatedAt: c.updatedAt,
        };
      })
    );
    return {
      key: `near_cost:${g.key}`,
      kind: 'other_cost',
      matchType: 'near',
      label: items[0].title.slice(0, 64),
      reason: g.reason,
      keepId: items[0].id,
      items,
    };
  });

  const exactAll = [...projGroups, ...poGroups, ...paymentGroups, ...exactCostGroups, ...pettyGroups];
  return {
    projects: projGroups,
    purchaseOrders: poGroups,
    payments: paymentGroups,
    otherCosts: exactCostGroups,
    pettyCash: pettyGroups,
    nearMatches,
    exactGroupCount: exactAll.length,
    exactExtraCount: exactAll.reduce((sum, g) => sum + g.items.length - 1, 0),
    nearGroupCount: nearMatches.length,
    nearExtraCount: nearMatches.reduce((sum, g) => sum + g.items.length - 1, 0),
  };
}

export function getRecommendedDuplicateDeleteIds(groups: CommercialDuplicateGroup[]): Set<string> {
  const out = new Set<string>();
  for (const g of groups) {
    for (const item of g.items) {
      if (item.id !== g.keepId) out.add(item.id);
    }
  }
  return out;
}
