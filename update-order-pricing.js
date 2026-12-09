/**
 * ============================================================================
 * UPDATE ORDER PRICING - Script
 * ============================================================================
 * 
 * This script updates a specific order's pricing breakdown with correct values.
 * 
 * Target Order: ORD-1769875746815
 * 
 * USAGE:
 * node update-order-pricing.js
 * 
 * OPTIONS:
 * --dry-run    Show what would be changed without actually changing anything
 * --verbose    Show detailed output
 * 
 * EXAMPLES:
 * node update-order-pricing.js --dry-run          # Preview changes
 * node update-order-pricing.js --dry-run --verbose # Preview with details
 * node update-order-pricing.js                    # Actually update the order
 * 
 * ============================================================================
 */

require('dotenv').config();
const mongoose = require('mongoose');

// Parse command line arguments
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const VERBOSE = args.includes('--verbose');

// Target order ID
const TARGET_ORDER_ID = 'ORD-1769875746815';

// New pricing values
const NEW_PRICING = {
  transportBreakdown: {
    distance: 329.32,
    costPerKm: 1.2,
    baseCost: 395.2,
    totalCost: 395.2,
    vatOnTransport: 82.992,
    durationMinutes: null,
    numberOfBoxes: null,
    costPerBox: null,
  },
  basePrice: 120,
  rentalSurcharge: 0,
  deliveryFee: 395.2,
  deliveryVat: 82.992,
  deliveryTotal: 395.2,
  transportCost: 395.2,
  subtotalBeforeVat: 515.2,
  vat: 108.192,
  grandTotal: 623.392,
};

async function updateOrderPricing() {
  console.log('\n' + '='.repeat(70));
  console.log('💰 UPDATE ORDER PRICING - Script');
  console.log('='.repeat(70));
  
  if (DRY_RUN) {
    console.log('⚠️  DRY RUN MODE - No changes will be made\n');
  } else {
    console.log('🚨 LIVE MODE - Changes will be saved to database\n');
  }

  // Connect to MongoDB
  const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/licht-letters';
  
  console.log(`📡 Connecting to MongoDB...`);
  console.log(`   URI: ${MONGO_URI.replace(/\/\/[^:]+:[^@]+@/, '//***:***@')}\n`);

  try {
    await mongoose.connect(MONGO_URI);
    console.log('✅ Connected to MongoDB\n');
  } catch (err) {
    console.error('❌ Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }

  // Get the orders collection
  const db = mongoose.connection.db;
  const ordersCollection = db.collection('orders');

  // Find the target order
  console.log(`🔍 Searching for order: ${TARGET_ORDER_ID}...\n`);
  
  const order = await ordersCollection.findOne({ orderId: TARGET_ORDER_ID });

  if (!order) {
    console.error(`❌ Order not found: ${TARGET_ORDER_ID}\n`);
    await mongoose.disconnect();
    process.exit(1);
  }

  console.log('✅ Order found!\n');
  
  if (VERBOSE) {
    console.log('📦 Order Details:');
    console.log(`   Order ID: ${order.orderId}`);
    console.log(`   Customer: ${order.customerDetails?.fullName || 'N/A'}`);
    console.log(`   Email: ${order.customerDetails?.email || 'N/A'}`);
    console.log(`   Order Type: ${order.orderType}`);
    console.log(`   Created: ${order.createdAt}\n`);
  }

  console.log('-'.repeat(70));
  console.log('📊 CURRENT PRICING:');
  console.log('-'.repeat(70));
  
  const currentPricing = order.priceBreakdown || {};
  console.log(`   Base Price: €${currentPricing.basePrice || 0}`);
  console.log(`   Rental Surcharge: €${currentPricing.rentalSurcharge || 0}`);
  console.log(`   Delivery Fee: €${currentPricing.deliveryFee || 0}`);
  console.log(`   Transport Cost: €${currentPricing.transportCost || 0}`);
  console.log(`   Subtotal Before VAT: €${currentPricing.subtotalBeforeVat || 0}`);
  console.log(`   VAT: €${currentPricing.vat || 0}`);
  console.log(`   Grand Total: €${currentPricing.grandTotal || 0}`);
  
  if (currentPricing.transportBreakdown) {
    console.log(`\n   Transport Breakdown:`);
    console.log(`      Distance: ${currentPricing.transportBreakdown.distance || 'N/A'} km`);
    console.log(`      Cost per km: €${currentPricing.transportBreakdown.costPerKm || 'N/A'}`);
    console.log(`      Base Cost: €${currentPricing.transportBreakdown.baseCost || 'N/A'}`);
  } else {
    console.log(`\n   Transport Breakdown: Not set`);
  }

  console.log('\n' + '-'.repeat(70));
  console.log('🆕 NEW PRICING:');
  console.log('-'.repeat(70));
  console.log(`   Base Price: €${NEW_PRICING.basePrice}`);
  console.log(`   Rental Surcharge: €${NEW_PRICING.rentalSurcharge}`);
  console.log(`   Delivery Fee: €${NEW_PRICING.deliveryFee}`);
  console.log(`   Transport Cost: €${NEW_PRICING.transportCost}`);
  console.log(`   Subtotal Before VAT: €${NEW_PRICING.subtotalBeforeVat}`);
  console.log(`   VAT: €${NEW_PRICING.vat}`);
  console.log(`   Grand Total: €${NEW_PRICING.grandTotal}`);
  console.log(`\n   Transport Breakdown:`);
  console.log(`      Distance: ${NEW_PRICING.transportBreakdown.distance} km`);
  console.log(`      Cost per km: €${NEW_PRICING.transportBreakdown.costPerKm}`);
  console.log(`      Base Cost: €${NEW_PRICING.transportBreakdown.baseCost}`);
  console.log(`      Total Cost: €${NEW_PRICING.transportBreakdown.totalCost}`);

  // Prepare update
  const updateData = {
    $set: {
      'priceBreakdown.basePrice': NEW_PRICING.basePrice,
      'priceBreakdown.rentalSurcharge': NEW_PRICING.rentalSurcharge,
      'priceBreakdown.deliveryFee': NEW_PRICING.deliveryFee,
      'priceBreakdown.deliveryVat': NEW_PRICING.deliveryVat,
      'priceBreakdown.deliveryTotal': NEW_PRICING.deliveryTotal,
      'priceBreakdown.transportCost': NEW_PRICING.transportCost,
      'priceBreakdown.subtotalBeforeVat': NEW_PRICING.subtotalBeforeVat,
      'priceBreakdown.vat': NEW_PRICING.vat,
      'priceBreakdown.grandTotal': NEW_PRICING.grandTotal,
      'priceBreakdown.transportBreakdown': NEW_PRICING.transportBreakdown,
      'totalAmount': NEW_PRICING.grandTotal,
      'distanceKm': NEW_PRICING.transportBreakdown.distance,
    }
  };

  if (!DRY_RUN) {
    console.log('\n' + '-'.repeat(70));
    console.log('💾 UPDATING ORDER...\n');
    
    try {
      const result = await ordersCollection.updateOne(
        { orderId: TARGET_ORDER_ID },
        updateData
      );

      if (result.modifiedCount === 1) {
        console.log('✅ Order updated successfully!\n');
      } else {
        console.log('⚠️  Order found but not modified (values may be the same)\n');
      }

      // Verify the update
      const updatedOrder = await ordersCollection.findOne({ orderId: TARGET_ORDER_ID });
      
      console.log('-'.repeat(70));
      console.log('✅ VERIFIED UPDATED VALUES:');
      console.log('-'.repeat(70));
      console.log(`   Base Price: €${updatedOrder.priceBreakdown?.basePrice || 0}`);
      console.log(`   Delivery Fee: €${updatedOrder.priceBreakdown?.deliveryFee || 0}`);
      console.log(`   Transport Cost: €${updatedOrder.priceBreakdown?.transportCost || 0}`);
      console.log(`   Subtotal Before VAT: €${updatedOrder.priceBreakdown?.subtotalBeforeVat || 0}`);
      console.log(`   VAT: €${updatedOrder.priceBreakdown?.vat || 0}`);
      console.log(`   Grand Total: €${updatedOrder.priceBreakdown?.grandTotal || 0}`);
      console.log(`   Total Amount: €${updatedOrder.totalAmount || 0}`);
      console.log(`   Distance: ${updatedOrder.distanceKm || 'N/A'} km\n`);

    } catch (err) {
      console.error('❌ Error updating order:', err.message);
      await mongoose.disconnect();
      process.exit(1);
    }
  } else {
    console.log('\n' + '-'.repeat(70));
    console.log('⚠️  DRY RUN - No changes made');
    console.log('   Run without --dry-run to apply changes.\n');
  }

  console.log('='.repeat(70));
  console.log('📊 SUMMARY');
  console.log('='.repeat(70));
  console.log(`   Order ID: ${TARGET_ORDER_ID}`);
  console.log(`   Customer: ${order.customerDetails?.fullName || 'N/A'}`);
  console.log(`   Status: ${DRY_RUN ? 'Preview Only' : 'Updated'}`);
  console.log(`   New Grand Total: €${NEW_PRICING.grandTotal}`);
  console.log(`   Transport Distance: ${NEW_PRICING.transportBreakdown.distance} km`);
  console.log('='.repeat(70) + '\n');

  // Disconnect
  await mongoose.disconnect();
  console.log('📡 Disconnected from MongoDB\n');
}

// Run the script
updateOrderPricing().catch(err => {
  console.error('❌ Unhandled error:', err);
  process.exit(1);
});