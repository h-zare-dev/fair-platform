export type SalesRow = {
  day: string | null;
  admin: string | null;
  name: string | null;
  amount: string;
  bytes: string;
  created: string;
  renewed: string;
  pending: number;
};
export function sales(rows: SalesRow[]) {
  const managers: {
    id: string;
    name: string;
    amount: bigint;
    bytes: bigint;
    pending: number;
  }[] = [];
  const days: { day: string; amount: bigint; bytes: bigint }[] = [];
  let amount = 0n,
    bytes = 0n,
    created = 0n,
    renewed = 0n;
  for (const r of rows) {
    const price = BigInt(r.amount),
      size = BigInt(r.bytes);
    if (r.admin !== null) {
      managers.push({
        id: r.admin,
        name: r.name || r.admin,
        amount: price,
        bytes: size,
        pending: r.pending,
      });
    } else if (r.day) {
      days.push({ day: r.day, amount: price, bytes: size });
      amount += price;
      bytes += size;
      created += BigInt(r.created);
      renewed += BigInt(r.renewed);
    }
  }
  return {
    amount,
    bytes,
    created,
    renewed,
    other: amount - created - renewed,
    days,
    managers: managers.sort((a, b) =>
      a.amount === b.amount
        ? a.id.localeCompare(b.id)
        : a.amount > b.amount
          ? -1
          : 1,
    ),
  };
}
