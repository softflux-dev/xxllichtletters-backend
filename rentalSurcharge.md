# Rental Surcharge Calculation

## Overview
Rental pricing is **one-time** (no multiplication by days). The letter price is charged once for the whole rental period. A surcharge is applied **once** when the rental duration exceeds the configured threshold (same total whether you rent 4 days or 20 days beyond threshold).

## Configuration
The rental surcharge settings are stored in `TransportSettings` model:

```javascript
rentalSurcharge: {
  applySurchargeAfterDays: 3,    // Threshold in days
  surchargePercentage: 50        // Percentage of one-time base price
}
```

**Current Settings:**
- **Threshold:** 3 days
- **Surcharge Percentage:** 50%

## Calculation Logic

### One-Time Pricing
1. **One-Time Base Price** = Sum of (item rental price × quantity) — charged once, not multiplied by days.
2. **One-Time Surcharge** = One-Time Base Price × (Surcharge Percentage / 100), applied only when rental days **>** threshold.

### When Surcharge Applies
- **Rental days ≤ threshold:** No surcharge. rentalSurcharge = 0. Total letters = One-Time Base Price.
- **Rental days > threshold:** rentalSurcharge = Base + (Base × surcharge %) (stored in one field). Total letters = basePrice + rentalSurcharge. Same total for 4 days or 20 days.

### Formula
```
oneTimeBasePrice = sum(item rental price × quantity)   // no × days
surchargeAmount = (rentalDays > threshold) ? round(oneTimeBasePrice × surchargePercentage / 100, 2) : 0
rentalSurcharge = (rentalDays > threshold) ? round(oneTimeBasePrice + surchargeAmount, 2) : 0   // stored value = base + surcharge when over threshold
rentalTotal = basePrice + rentalSurcharge   // e.g. 30 + 45 = 75 when over threshold
grandTotal = rentalTotal + deliveryFee + VAT
```

### Example Calculation

**Order Details:**
- 3 × Letter "A" at €10 each
- One-Time Base Price: €30 (no multiplication by days)
- Rental Duration: 5 days
- Threshold: 3 days
- Surcharge: 50% of base

**Calculation:**
- 5 days > 3 → surcharge applies once.
- Surcharge amount: €30 × 50% = €15
- **rentalSurcharge (stored):** €30 + €15 = **€45**
- **Rental total (letters):** basePrice + rentalSurcharge = €30 + €45 = **€75**
- (Same €75 for 4 days or 20 days once over threshold.)

**Final Breakdown (e.g. with €30 transport):**
- Base Price: €30
- Rental Surcharge: €45 (base + 50% = line total when over threshold)
- Rental total (letters): €75
- Subtotal (excl. VAT): €75 + €30 = **€105** → + VAT → Grand Total

## More Examples

### Example 1: 2-Day Rental (No Surcharge)
- One-Time Base Price: €50
- Rental Duration: 2 days
- Threshold: 3 days
- **Calculation:** 2 ≤ 3 → no surcharge
- **Base Price:** €50
- **Rental Surcharge:** €0
- **Rental total:** €50

### Example 2: 3-Day Rental (No Surcharge)
- One-Time Base Price: €50
- Rental Duration: 3 days
- Threshold: 3 days
- **Calculation:** 3 ≤ 3 → no surcharge
- **Base Price:** €50
- **Rental Surcharge:** €0
- **Rental total:** €50

### Example 3: 4-Day or 20-Day Rental (Surcharge Once)
- One-Time Base Price: €50
- Surcharge: 50%
- Threshold: 3 days
- **Calculation:** 4 > 3 (or 20 > 3) → surcharge once: rentalSurcharge = €50 + (€50 × 50%) = €50 + €25 = €75
- **Base Price:** €50
- **Rental Surcharge (stored):** €75 (base + surcharge amount)
- **Rental total:** €50 + €75 = **€125** (same for 4 or 20 days)

## Implementation Details

### Where It's Calculated
The rental pricing is calculated in `utilities/orderPricing.js` in the `calculateOrderTotal` function.

### Code Flow
1. **Calculate Rental Days:** From delivery date to pickup date
2. **Calculate One-Time Base Price:** Sum of (item rental price × quantity) — no multiplication by days
3. **Fetch Surcharge Settings:** From TransportSettings
4. **Apply Surcharge:** If rental days > threshold, rentalSurcharge = base + (base × surcharge %) (once); else 0
5. **Return Breakdown:** basePrice, rentalSurcharge, no per-day table (rentalDayBreakdown = [])

### Price Breakdown Structure
```javascript
{
  basePrice: 30,              // One-time letter total (no × days)
  rentalSurcharge: 45,        // When over threshold: base + (base × surcharge %) = 30 + 15
  rentalTotal: 75,            // basePrice + rentalSurcharge (for UI: show as "Totaal verhuur")
  rentalDayBreakdown: [],     // No per-day table
  deliveryFee: 30,
  subtotalBeforeVat: 105,     // basePrice + rentalSurcharge + deliveryFee
  vat: 22.05,
  grandTotal: 127.05
}
```

## Admin UI (GET order by id)
The API returns `pricing.breakdown.rentalTotal` for rental orders (base + surcharge). The UI should display:
- **Totaal verhuur (letters):** `rentalTotal` (e.g. €75.00 when over threshold) — not only `basePrice` (€30).
- **Vervoer:** `transportCost` / `deliveryFee` (e.g. €30.00)
- **Subtotaal (excl. btw):** `subtotalBeforeVat` (e.g. €105.00 when over threshold with €30 transport)
- **Btw (21%):** `vat` (e.g. €15.75)
- **Totaalbedrag:** `grandTotal` (e.g. €90.75)

VAT is applied once on the full subtotal (letters + transport); there is no double VAT.

## PDF Quote
The quote PDF no longer shows a per-day rental table. For rental orders it shows a short summary:
- **Huurprijs:** one-time base
- **Verhuurtoeslag:** one-time surcharge (if any)
- **Totaal verhuur:** base + surcharge

## Important Notes

1. **One-Time Letter Total:** Letter price is charged once for the rental, not per day.
2. **One-Time Surcharge:** When rental days > threshold, surcharge is applied once (same total for 4 or 20 days).
3. **Threshold is Exclusive:** Rental days equal to threshold do NOT get surcharge.
4. **VAT Applied Last:** VAT is calculated on the total (base + surcharge + delivery).

## Configuration Updates
To change the surcharge settings, update the `TransportSettings` document via the admin API:
- `rentalSurcharge.applySurchargeAfterDays` - Change the threshold
- `rentalSurcharge.surchargePercentage` - Change the percentage (applied once to base when days > threshold)
