export const SALE_SLIP_POLICY = 'private-sale-slip-v1';

// Posting validates the actual upload and claims it for this source. Check
// the request shape before creating sale rows or calculating stock postings.
export function saleSlipPhotos(uris) {
  if (!Array.isArray(uris) || !uris.length) throw Error('Attach a clear supply receipt photo before recording the sale.');
  if (uris.length > 8 || new Set(uris).size !== uris.length ||
      uris.some(uri => typeof uri !== 'string' || !uri.startsWith('private/') || uri.length > 2000))
    throw Error('Attach valid private receipt photos.');
  return uris;
}

export function sameSaleSlipPhotos(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  const sorted = [...right].sort();
  return [...left].sort().every((uri, index) => uri === sorted[index]);
}
