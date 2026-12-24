/** Returns the stored customer price when available, otherwise applies the
 * existing 3% customer uplift to the base price. */
export function getCustomerFacingPrice(
  basePrice: number | string | null | undefined,
  customerPrice?: number | string | null,
): number {
  const storedPrice = customerPrice == null || customerPrice === ''
    ? NaN
    : Number(customerPrice);

  if (Number.isFinite(storedPrice) && storedPrice > 0) {
    return storedPrice;
  }

  const amount = Number(basePrice);
  if (!Number.isFinite(amount) || amount <= 0) return 0;

  return Math.round((amount * 1.03 + Number.EPSILON) * 100) / 100;
}

export function formatCustomerPrice(price: number): string {
  return `₹${price.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
