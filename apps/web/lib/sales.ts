export type SalesRow = {
  day: string;
  admin: string;
  name: string | null;
  amount: string;
  bytes: string;
  created: string;
  renewed: string;
  pending: number;
};
export function sales(rows: SalesRow[]) {
  const managers = new Map<
    string,
    { id: string; name: string; amount: bigint; bytes: bigint; pending: number }
  >();
  const days = new Map<
    string,
    { day: string; amount: bigint; bytes: bigint }
  >();
  let amount = 0n,
    bytes = 0n,
    created = 0n,
    renewed = 0n;
  for (const r of rows) {
    const m = managers.get(r.admin) ?? {
      id: r.admin,
      name: r.admin,
      amount: 0n,
      bytes: 0n,
      pending: 0,
    };
    const d = days.get(r.day) ?? { day: r.day, amount: 0n, bytes: 0n };
    const price = BigInt(r.amount),
      size = BigInt(r.bytes);
    amount += price;
    bytes += size;
    created += BigInt(r.created);
    renewed += BigInt(r.renewed);
    m.amount += price;
    m.bytes += size;
    m.pending += r.pending;
    m.name = r.name || m.name;
    d.amount += price;
    d.bytes += size;
    managers.set(r.admin, m);
    days.set(r.day, d);
  }
  return {
    amount,
    bytes,
    created,
    renewed,
    other: amount - created - renewed,
    days: [...days.values()],
    managers: [...managers.values()].sort((a, b) =>
      a.amount === b.amount
        ? a.id.localeCompare(b.id)
        : a.amount > b.amount
          ? -1
          : 1,
    ),
  };
}
