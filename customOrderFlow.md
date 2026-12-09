# Custom Order Flow Documentation

## Overview
Custom orders are special Sale orders that require manual pricing by the admin. Unlike standard orders where prices are calculated automatically, custom orders go through a review and quote approval process.

## Order Type Identification
- **Order Type:** `Sale`
- **Sale Type:** `custom` (in `saleDetails.saleType`)
- **Custom Order Status:** Tracks the quote approval state

## Complete Flow

### 1. Customer Requests Quote (POST `/api/orders/request-quote`)

#### Request Body
```json
{
  "orderType": "Sale",
  "saleDetails": {
    "saleType": "custom",
    "designType": "Logo|Icon|Symbol|Other|Combinatie",
    "enteredItem": "ABC123",
    "selectedItems": ["Letter (A,B,C)"],
    "quantity": 1,
    "expectedDeliveryDate": "2025-12-25",
    "preferredColorsAndFonts": "Red and blue, bold font",
    "designDescription": "Custom logo design description",
    "referenceImage": {
      "url": "https://...",
      "uploadedAt": "2025-12-23T10:00:00.000Z"
    }
  },
  "customerDetails": {
    "fullName": "John Doe",
    "email": "john@example.com",
    "phoneNumber": "+31612345678",
    "city": "Amsterdam",
    "deliveryAddress": "Damrak 1, 1012 LG Amsterdam"
  }
}
```

#### Process Steps
1. **Validation:**
   - Validates all required customer details
   - Validates that all characters in `enteredItem` exist in inventory
   - Removes commas and spaces from `enteredItem`

2. **Order Creation:**
   - Creates order with `orderType: "Sale"`
   - Sets `saleDetails.saleType: "custom"`
   - Sets `customOrderStatus: "pending_admin_quote"`
   - Sets `orderStatus.sale: "new"`
   - Sets `paymentStatus: "unpaid"`
   - **NO automatic price calculation**
   - **NO email sent to customer**

3. **Notifications:**
   - Creates in-app notification for admin: `"Aangepaste Bestelling Aangemaakt - {orderId}"`
   - Sends email to admin using `customQuoteRequested.ejs` template
   - Email sent to: `process.env.ADMIN_EMAIL` (or `admin@sirldital.com` as fallback)
   - Email subject: `"Nieuwe Aangepaste Offerte Aanvraag - {orderId}"`

4. **Response:**
   - Returns order details with `isCustomOrder: true`
   - Message: "Aangepaste bestelling succesvol ingediend. U ontvangt een e-mail zodra de beheerder het betalingsbedrag heeft ingesteld."

### 2. Admin Reviews and Sets Payment Amount (PUT `/api/orders/set-custom-payment/:orderId`)

#### Request Body
```json
{
  "paymentAmount": 500.00
}
```

#### Process Steps
1. **Validation:**
   - Verifies order exists
   - Verifies order is a custom order (`saleType === "custom"`)
   - Verifies `customOrderStatus !== "quote_sent"` (prevents duplicate quotes)
   - Validates `paymentAmount > 0`

2. **Price Calculation:**
   - `basePrice = paymentAmount` (admin-entered amount)
   - `subtotalBeforeVat = basePrice`
   - `vatAmount = subtotalBeforeVat × 0.21` (21% VAT)
   - `grandTotal = subtotalBeforeVat + vatAmount`
   - No delivery fees or transport costs for custom orders

3. **Order Update:**
   - Updates `order.totalAmount = grandTotal`
   - Updates `order.priceBreakdown` with calculated values
   - Sets `order.customOrderStatus = "quote_sent"`
   - Saves order

4. **Customer Notification:**
   - Generates payment link: `https://letter-web-ten.vercel.app/payment/{orderId}`
   - Sends email to customer using `customQuoteAccepted.ejs` template
   - Email subject: `"Uw Offerte is Goedgekeurd - {orderId}"` (NL) or `"Your Quote Has Been Accepted - {orderId}"` (EN)
   - Email includes:
     - Order details
     - Total amount with breakdown
     - Payment link button

5. **Admin Notification:**
   - Creates in-app notification: `"Aangepaste Bestelling Offerte Ingesteld - {orderId}"`

6. **Response:**
   - Returns updated order with payment details

### 3. Customer Pays (Frontend Payment Flow)

#### Payment Link
- URL: `https://letter-web-ten.vercel.app/payment/{orderId}`
- Frontend handles Stripe payment integration
- Backend receives payment confirmation via webhook or API

#### After Payment
- `paymentStatus` changes to `"paid"`
- `orderStatus.sale` changes to `"planned"`
- If `expectedDeliveryDate` is null, it's set to `order.createdAt` (for calendar display)
- Driver notifications are sent (if payment webhook triggers it)

## Order Status Flow

### Custom Order Status Values
- `null` - Initial state (should not occur for custom orders)
- `"pending_admin_quote"` - Order created, waiting for admin to set price
- `"quote_sent"` - Admin has set price and customer has been notified

### Payment Status
- `"unpaid"` - Default, until customer pays
- `"paid"` - After successful payment

### Order Status (Sale)
- `"new"` - Order created, quote pending
- `"planned"` - Quote sent and payment received

## Key Differences from Standard Orders

| Feature | Standard Sale Order | Custom Order |
|---------|-------------------|--------------|
| Price Calculation | Automatic | Manual (admin sets) |
| Email on Creation | Yes (quote confirmation) | No |
| Email on Quote | N/A | Yes (when admin sets price) |
| Delivery Method | Required | Not required |
| Transport Cost | Calculated | Fixed (€30 from settings) |
| Custom Order Status | N/A | Tracked |
| Payment Link | Generated immediately | Generated after admin sets price |

## API Endpoints

### Create Custom Order
- **Endpoint:** `POST /api/orders/request-quote`
- **Auth:** Not required (public)
- **Response:** Order details with `isCustomOrder: true`

### Set Payment Amount (Admin Only)
- **Endpoint:** `PUT /api/orders/set-custom-payment/:orderId`
- **Auth:** `verifyAdmin` middleware required
- **Response:** Updated order with payment details

## Email Templates

### Admin Email: `customQuoteRequested.ejs`
- **Sent to:** `process.env.ADMIN_EMAIL`
- **When:** Immediately after custom order creation
- **Contains:**
  - Order details
  - Customer information
  - Design description and preferences
  - Action required notice

### Customer Email: `customQuoteAccepted.ejs`
- **Sent to:** Customer email
- **When:** After admin sets payment amount
- **Contains:**
  - Quote approval confirmation
  - Price breakdown
  - Payment link

## Database Schema

### Order Model Fields (Relevant to Custom Orders)
```javascript
{
  orderType: "Sale",
  saleDetails: {
    saleType: "custom",
    designType: String,
    designDescription: String,
    preferredColorsAndFonts: String,
    referenceImage: {
      url: String,
      uploadedAt: Date
    },
    expectedDeliveryDate: Date,
    enteredItem: String,
    orderedItems: Array
  },
  customOrderStatus: "pending_admin_quote" | "quote_sent" | null,
  paymentStatus: "unpaid" | "paid",
  orderStatus: {
    sale: "new" | "planned"
  },
  priceBreakdown: {
    basePrice: Number,
    vat: Number,
    grandTotal: Number,
    // No deliveryFee or transportCost for custom orders
  }
}
```

## Error Handling

### Common Errors
1. **Invalid Order ID:** `"Bestelling niet gevonden"` (404)
2. **Not a Custom Order:** `"Dit is geen aangepaste bestelling"` (400)
3. **Quote Already Sent:** `"Offerte is al verzonden voor deze bestelling"` (400)
4. **Invalid Payment Amount:** `"Geldig betalingsbedrag is vereist"` (400)
5. **Missing Characters:** `"Het karakter 'X' dat u heeft besteld bestaat niet in de inventaris"` (400)

## Testing Checklist

- [ ] Create custom order with all required fields
- [ ] Verify no email sent to customer on creation
- [ ] Verify admin receives `customQuoteRequested` email
- [ ] Verify in-app notification created for admin
- [ ] Set payment amount as admin
- [ ] Verify customer receives `customQuoteAccepted` email
- [ ] Verify payment link is correct
- [ ] Verify price breakdown is correct (base + VAT)
- [ ] Verify `customOrderStatus` updates to `"quote_sent"`
- [ ] Verify cannot set payment amount twice
- [ ] Verify payment flow works after quote sent

## Notes

- Custom orders do NOT calculate delivery costs automatically
- Transport cost is fixed at €30 (from `transportSettings.deliveryCharges`) if needed
- The `enteredItem` field is still validated against inventory (characters must exist)
- Admin email preferences are checked before sending notifications
- All dates are stored in UTC and converted for display

