import { VAT_RATE_BP } from '../constants';
import { assertHalalas, mulDivRoundHalfUp, type Halalas } from '../money';

/**
 * VAT amounts for one line (or a sum of lines). Invariant: gross = net + vat.
 * Menu prices are VAT-inclusive, so `gross` is what the customer pays.
 */
export type VatSplit = { gross: Halalas; net: Halalas; vat: Halalas };

function assertRate(rateBp: number): void {
  if (!Number.isSafeInteger(rateBp) || rateBp < 0) {
    throw new RangeError(`VAT rateBp must be a non-negative integer, got ${rateBp}`);
  }
}

/**
 * Extracts VAT from a VAT-inclusive amount:
 * `vat = roundHalfUpDiv(gross × rateBp, 10000 + rateBp)`, `net = gross − vat`.
 *
 * Policy: apply PER LINE (after the line's discount), then add the lines with `sumVatSplits`.
 * The order's VAT is the sum of the rounded line VATs, never re-derived from the order total, so
 * there is no drift between the lines and the totals.
 *
 * Examples at 15 %: 1150 → {net 1000, vat 150}; 100 → vat 13 (13.04); 1 → vat 0; 7 → vat 1 (0.91).
 * At 15 % an exact .5 tie cannot occur (vat = 3·gross/23), so half-up only matters at other rates.
 * Negative gross (refund lines) is allowed and mirrors exactly: split(-g) = -split(g).
 * Exact for every safe-integer gross (BigInt is used when gross × rateBp exceeds 2^53).
 * @throws RangeError if gross is not a safe integer or rateBp is negative/non-integer.
 */
export function splitVatInclusive(grossHalalas: Halalas, rateBp: number = VAT_RATE_BP): VatSplit {
  assertHalalas(grossHalalas, 'splitVatInclusive gross');
  assertRate(rateBp);
  const vat = mulDivRoundHalfUp(grossHalalas, rateBp, 10000 + rateBp);
  const net = grossHalalas - vat;
  return { gross: grossHalalas === 0 ? 0 : grossHalalas, net: net === 0 ? 0 : net, vat };
}

/**
 * VAT on a VAT-exclusive (net) amount: `roundHalfUpDiv(net × rateBp, 10000)`. Used for expenses
 * entered net of VAT. Example: vatOnNet(1000) = 150; vatOnNet(10) = 1.5 → 2; vatOnNet(-10) = -2.
 * @throws RangeError if net is not a safe integer, rateBp is negative/non-integer, or the result is
 * unsafe.
 */
export function vatOnNet(netHalalas: Halalas, rateBp: number = VAT_RATE_BP): Halalas {
  assertHalalas(netHalalas, 'vatOnNet net');
  assertRate(rateBp);
  return mulDivRoundHalfUp(netHalalas, rateBp, 10000);
}

/**
 * Field-wise sum of splits. Each input is checked for the invariant gross = net + vat, so a
 * hand-built or corrupted split cannot silently unbalance totals. Empty input → all zeros.
 * @throws RangeError if a split is not made of safe integers, breaks the invariant, or a sum
 * leaves the safe-integer range.
 */
export function sumVatSplits(splits: VatSplit[]): VatSplit {
  let gross = 0;
  let net = 0;
  let vat = 0;
  splits.forEach((s, i) => {
    assertHalalas(s.gross, `splits[${i}].gross`);
    assertHalalas(s.net, `splits[${i}].net`);
    assertHalalas(s.vat, `splits[${i}].vat`);
    if (s.net + s.vat !== s.gross) {
      throw new RangeError(
        `splits[${i}] is inconsistent: net ${s.net} + vat ${s.vat} !== gross ${s.gross}`,
      );
    }
    gross += s.gross;
    net += s.net;
    vat += s.vat;
    assertHalalas(gross, 'sumVatSplits gross total');
    assertHalalas(net, 'sumVatSplits net total');
    assertHalalas(vat, 'sumVatSplits vat total');
  });
  return { gross: gross === 0 ? 0 : gross, net: net === 0 ? 0 : net, vat: vat === 0 ? 0 : vat };
}
