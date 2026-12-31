const currencyFormatters = new Map();

export const paymentMethods = [
  ["CASH", "Cash"],
  ["UPI", "UPI"],
  ["CARD", "Card"],
  ["BANK_TRANSFER", "Bank Transfer"],
  ["OTHER", "Other"],
];

export function normalizeOptionalCurrencyAmount(value, label) {
  if (value == null || String(value).trim() === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`${label} must be a non-negative amount.`);
  }
  const cents = Math.round(amount * 100);
  if (Math.abs(amount * 100 - cents) > 0.0000001) {
    throw new Error(`${label} must have no more than two decimal places.`);
  }
  return cents / 100;
}

export function calculatePaymentSummary(totalAmount, payments = []) {
  const parsedInput = totalAmount == null || totalAmount === "" ? NaN : Number(totalAmount);
  const parsedTotal = Number.isFinite(parsedInput)
    ? Math.round((parsedInput + Number.EPSILON) * 100) / 100
    : NaN;
  const validTotal = Number.isFinite(parsedTotal);
  const paidInCents = payments.reduce((sum, payment) => {
    const amount = Number(payment.amount);
    return sum + (Number.isFinite(amount) ? Math.round((amount + Number.EPSILON) * 100) : 0);
  }, 0);
  const totalPaid = paidInCents / 100;
  const remainingBalance = validTotal
    ? Math.round((parsedTotal - totalPaid + Number.EPSILON) * 100) / 100
    : null;

  let paymentStatus = "UNPAID";
  if (totalPaid > 0) {
    paymentStatus = validTotal && totalPaid < parsedTotal
      ? "PARTIALLY PAID"
      : "PAID";
  }

  return {
    totalAmount: validTotal ? parsedTotal : null,
    totalPaid,
    remainingBalance,
    paymentStatus,
  };
}

export function formatCurrency(value, minimumFractionDigits = 2) {
  if (value == null || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";

  if (!currencyFormatters.has(minimumFractionDigits)) {
    currencyFormatters.set(minimumFractionDigits, new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits,
      maximumFractionDigits: 2,
    }));
  }
  return currencyFormatters.get(minimumFractionDigits).format(amount);
}

export function getPaymentLimitError(amount, remainingBalance) {
  const availableBalance = Math.max(0, remainingBalance);
  return amount > availableBalance
    ? `Payment exceeds the remaining balance of ${formatCurrency(availableBalance, 0)}.`
    : null;
}
