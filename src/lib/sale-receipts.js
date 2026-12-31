// A fully paid retail sale can be recorded even when no paper receipt was issued.
export function isDirectConsumerSale(customer, paymentType, replacements, amountDue = 0) {
  return customer?.category === 'cash_customer' && paymentType === 'cash' && !replacements?.length && amountDue === 0;
}
