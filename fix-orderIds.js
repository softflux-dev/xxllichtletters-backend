/**
 * ============================================================================
 * FIX ORDER IDs - Migration Script (SAFE VERSION WITH REFERENCE UPDATES)
 * ============================================================================
 * 
 * This script finds all orders where orderId is set to a MongoDB ObjectId format
 * (24 hex characters) and regenerates them with proper "ORD-timestamp-random" format.
 * 
 * ⭐ ALSO UPDATES REFERENCES IN OTHER COLLECTIONS (notifications, etc.)
 * 
 * SAFETY FEATURES:
 *   ✅ Transaction support (all-or-nothing updates)
 *   ✅ Duplicate detection before applying changes
 *   ✅ Backup reminder before execution
 *   ✅ Finds and updates orderId references in other collections
 *   ✅ Rollback file generation for manual recovery
 *   ✅ Unique index awareness
 * 
 * USAGE:
 *   node fix-orderIds.js --dry-run           # Preview changes (SAFE)
 *   node fix-orderIds.js --dry-run --verbose # Preview with details
 *   node fix-orderIds.js                     # Actually fix the orders
 *   node fix-orderIds.js --skip-backup-check # Skip backup confirmation
 * 
 * ============================================================================
 */

require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

// Parse command line arguments
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const VERBOSE = args.includes('--verbose');
const SKIP_BACKUP_CHECK = args.includes('--skip-backup-check');

// MongoDB ObjectId regex (24 hex characters)
const MONGODB_OBJECTID_REGEX = /^[a-f0-9]{24}$/i;

// Track all generated orderIds to prevent duplicates within this run
const generatedOrderIds = new Set();

// Collections that may reference orderId
const COLLECTIONS_WITH_ORDERID = ['notifications', 'invoices', 'shipments', 'payments'];

// Generate a unique proper orderId with collision detection
const generateUniqueOrderId = async (createdAt, ordersCollection) => {
  const timestamp = createdAt ? new Date(createdAt).getTime() : Date.now();
  let attempts = 0;
  const maxAttempts = 100;
  
  while (attempts < maxAttempts) {
    // Use more random characters for better uniqueness
    const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    const newOrderId = `ORD-${timestamp}-${randomSuffix}`;
    
    // Check if this orderId was already generated in this run
    if (generatedOrderIds.has(newOrderId)) {
      attempts++;
      continue;
    }
    
    // Check if this orderId already exists in the database
    const existingOrder = await ordersCollection.findOne({ orderId: newOrderId });
    if (existingOrder) {
      attempts++;
      continue;
    }
    
    // Mark as used and return
    generatedOrderIds.add(newOrderId);
    return newOrderId;
  }
  
  throw new Error(`Failed to generate unique orderId after ${maxAttempts} attempts for timestamp ${timestamp}`);
};

// Prompt user for confirmation
const askQuestion = (question) => {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.toLowerCase().trim());
    });
  });
};

// Check for orderId references in other collections
const checkOrderIdReferences = async (db) => {
  console.log('\n🔍 Checking for orderId references in other collections...\n');
  
  const collections = await db.listCollections().toArray();
  const collectionsWithOrderId = [];
  
  for (const collection of collections) {
    if (collection.name === 'orders') continue;
    
    try {
      const coll = db.collection(collection.name);
      
      // Check for orderId field
      const count = await coll.countDocuments({ orderId: { $exists: true } });
      
      if (count > 0) {
        collectionsWithOrderId.push({ name: collection.name, count });
      }
    } catch (err) {
      // Skip collections we can't access
    }
  }
  
  return collectionsWithOrderId;
};

// Find all documents in other collections that reference the bad orderIds
const findReferencingDocuments = async (db, badOrderIds) => {
  const references = {};
  
  for (const collName of COLLECTIONS_WITH_ORDERID) {
    try {
      const coll = db.collection(collName);
      
      // Check if collection exists
      const exists = await db.listCollections({ name: collName }).hasNext();
      if (!exists) continue;
      
      // Find documents that reference any of the bad orderIds
      const docs = await coll.find({
        orderId: { $in: badOrderIds }
      }).toArray();
      
      if (docs.length > 0) {
        references[collName] = docs;
      }
    } catch (err) {
      // Skip collections we can't access
    }
  }
  
  return references;
};

// Generate rollback file
const generateRollbackFile = (orderChanges, referenceChanges) => {
  const rollbackDir = path.join(__dirname, 'backups');
  if (!fs.existsSync(rollbackDir)) {
    fs.mkdirSync(rollbackDir, { recursive: true });
  }
  
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rollbackPath = path.join(rollbackDir, `orderid-rollback-${timestamp}.json`);
  
  const rollbackData = {
    timestamp: new Date().toISOString(),
    description: 'Rollback data for orderId migration',
    orderChanges: orderChanges.map(c => ({
      _id: c._id.toString(),
      oldOrderId: c.oldOrderId,
      newOrderId: c.newOrderId
    })),
    referenceChanges: Object.entries(referenceChanges).map(([collName, docs]) => ({
      collection: collName,
      documents: docs.map(d => ({
        _id: d._id.toString(),
        orderId: d.orderId
      }))
    })),
    rollbackScriptOrders: `
// To rollback ORDERS, run this in MongoDB:
${orderChanges.map(c => `db.orders.updateOne({ _id: ObjectId("${c._id}") }, { $set: { orderId: "${c.oldOrderId}" } });`).join('\n')}
    `.trim(),
    rollbackScriptReferences: Object.entries(referenceChanges).map(([collName, docs]) => `
// To rollback ${collName.toUpperCase()}, run this in MongoDB:
${docs.map(d => `db.${collName}.updateMany({ orderId: "${d.newOrderId}" }, { $set: { orderId: "${d.oldOrderId}" } });`).join('\n')}
    `.trim()).join('\n\n')
  };
  
  fs.writeFileSync(rollbackPath, JSON.stringify(rollbackData, null, 2));
  return rollbackPath;
};

async function fixOrderIds() {
  console.log('\n' + '='.repeat(70));
  console.log('🔧 FIX ORDER IDs - Migration Script (WITH REFERENCE UPDATES)');
  console.log('='.repeat(70));
  
  if (DRY_RUN) {
    console.log('\n⚠️  DRY RUN MODE - No changes will be made\n');
  } else {
    console.log('\n🚨 LIVE MODE - Changes will be saved to database\n');
  }

  // Connect to MongoDB
  const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/licht-letters';
  
  console.log(`📡 Connecting to MongoDB...`);
  console.log(`   URI: ${MONGO_URI.replace(/\/\/[^:]+:[^@]+@/, '//<credentials>@')}\n`);
  
  try {
    await mongoose.connect(MONGO_URI);
    console.log('✅ Connected to MongoDB\n');
  } catch (err) {
    console.error('❌ Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }

  const db = mongoose.connection.db;
  const ordersCollection = db.collection('orders');

  // =========================================================================
  // STEP 1: Check for orderId references in other collections
  // =========================================================================
  const referencingCollections = await checkOrderIdReferences(db);
  
  if (referencingCollections.length > 0) {
    console.log('📋 orderId is referenced in other collections:');
    referencingCollections.forEach(c => {
      console.log(`   - ${c.name}: ${c.count} documents`);
    });
    console.log('\n   ✅ These will be updated automatically as part of this migration!\n');
  } else {
    console.log('✅ No orderId references found in other collections\n');
  }

  // =========================================================================
  // STEP 2: Check for unique index on orderId
  // =========================================================================
  console.log('🔍 Checking indexes on orders collection...\n');
  
  const indexes = await ordersCollection.indexes();
  const hasUniqueOrderIdIndex = indexes.some(idx => 
    idx.key && idx.key.orderId && idx.unique
  );
  
  if (hasUniqueOrderIdIndex) {
    console.log('✅ Unique index exists on orderId - duplicate detection enabled\n');
  } else {
    console.log('⚠️  No unique index on orderId - relying on script-level duplicate detection\n');
  }

  // =========================================================================
  // STEP 3: Find all orders with bad orderId
  // =========================================================================
  console.log('🔍 Searching for orders with invalid orderId...\n');
  
  const badOrders = await ordersCollection.find({
    orderId: { $regex: MONGODB_OBJECTID_REGEX }
  }).toArray();

  console.log(`📊 Found ${badOrders.length} orders with orderId matching MongoDB ObjectId format\n`);

  if (badOrders.length === 0) {
    console.log('✅ No orders need fixing!\n');
    await mongoose.disconnect();
    process.exit(0);
  }

  // Get the list of bad orderIds
  const badOrderIds = badOrders.map(o => o.orderId);

  // =========================================================================
  // STEP 4: Find all references to these bad orderIds in other collections
  // =========================================================================
  console.log('🔍 Finding references to bad orderIds in other collections...\n');
  
  const referencesToUpdate = {};
  
  for (const collInfo of referencingCollections) {
    try {
      const coll = db.collection(collInfo.name);
      
      // Find documents that reference any of the bad orderIds
      const docs = await coll.find({
        orderId: { $in: badOrderIds }
      }).toArray();
      
      if (docs.length > 0) {
        referencesToUpdate[collInfo.name] = docs;
        console.log(`   📎 ${collInfo.name}: ${docs.length} documents reference bad orderIds`);
      }
    } catch (err) {
      console.log(`   ⚠️  Could not check ${collInfo.name}: ${err.message}`);
    }
  }
  
  const totalReferences = Object.values(referencesToUpdate).reduce((sum, docs) => sum + docs.length, 0);
  console.log(`\n📊 Total references to update: ${totalReferences}\n`);

  // =========================================================================
  // STEP 5: Backup reminder (for non-dry-run)
  // =========================================================================
  if (!DRY_RUN && !SKIP_BACKUP_CHECK) {
    console.log('='.repeat(70));
    console.log('🛡️  BACKUP REMINDER');
    console.log('='.repeat(70));
    console.log('\n   Before running this migration, please ensure you have a backup:');
    console.log('\n   mongodump --uri="your-mongo-uri" --out=./backup-before-orderid-fix\n');
    
    const answer = await askQuestion('   Have you created a backup? (yes/no): ');
    if (answer !== 'yes') {
      console.log('\n❌ Please create a backup first, then run again.\n');
      await mongoose.disconnect();
      process.exit(0);
    }
    console.log('');
  }

  // =========================================================================
  // STEP 6: Generate new orderIds and build mapping
  // =========================================================================
  console.log('-'.repeat(70));
  console.log('📝 Generating new orderIds...\n');
  
  const orderChanges = [];
  const orderIdMapping = {}; // oldOrderId -> newOrderId
  
  for (const order of badOrders) {
    const oldOrderId = order.orderId;
    
    try {
      const newOrderId = await generateUniqueOrderId(order.createdAt, ordersCollection);
      
      orderIdMapping[oldOrderId] = newOrderId;
      
      if (VERBOSE) {
        console.log(`📦 Order: ${order._id}`);
        console.log(`   Customer: ${order.customerDetails?.fullName || 'N/A'}`);
        console.log(`   Type: ${order.orderType}`);
        console.log(`   Created: ${order.createdAt}`);
        console.log(`   Old orderId: ${oldOrderId}`);
        console.log(`   New orderId: ${newOrderId}\n`);
      }
      
      orderChanges.push({
        _id: order._id,
        customer: order.customerDetails?.fullName || 'N/A',
        orderType: order.orderType,
        createdAt: order.createdAt,
        oldOrderId,
        newOrderId
      });
      
    } catch (err) {
      console.error(`❌ Error generating orderId for order ${order._id}:`, err.message);
    }
  }

  // Check for any duplicates in our generated IDs
  const newOrderIdCounts = {};
  orderChanges.forEach(c => {
    newOrderIdCounts[c.newOrderId] = (newOrderIdCounts[c.newOrderId] || 0) + 1;
  });
  
  const duplicates = Object.entries(newOrderIdCounts).filter(([id, count]) => count > 1);
  if (duplicates.length > 0) {
    console.error('\n❌ DUPLICATE orderIds detected! This should not happen.');
    duplicates.forEach(([id, count]) => {
      console.error(`   ${id}: ${count} occurrences`);
    });
    console.error('\n   Aborting migration to prevent data corruption.\n');
    await mongoose.disconnect();
    process.exit(1);
  }
  
  console.log('✅ No duplicate orderIds detected in generated IDs\n');

  // =========================================================================
  // STEP 7: Build reference changes using the mapping
  // =========================================================================
  const referenceChanges = {};
  
  for (const [collName, docs] of Object.entries(referencesToUpdate)) {
    referenceChanges[collName] = docs.map(doc => ({
      _id: doc._id,
      oldOrderId: doc.orderId,
      newOrderId: orderIdMapping[doc.orderId] || doc.orderId // fallback to same if not in mapping
    }));
  }

  // =========================================================================
  // STEP 8: Apply changes (with transaction if not dry-run)
  // =========================================================================
  if (!DRY_RUN) {
    console.log('-'.repeat(70));
    console.log('💾 Applying changes with transaction support...\n');
    
    // Generate rollback file BEFORE making changes
    const rollbackPath = generateRollbackFile(orderChanges, referenceChanges);
    console.log(`📄 Rollback file created: ${rollbackPath}\n`);
    
    // Start a session for transaction
    const session = await mongoose.startSession();
    
    try {
      let fixedOrderCount = 0;
      let fixedReferenceCount = 0;
      
      await session.withTransaction(async () => {
        // Update orders
        console.log('   📦 Updating orders...');
        for (const change of orderChanges) {
          await ordersCollection.updateOne(
            { _id: change._id },
            { $set: { orderId: change.newOrderId } },
            { session }
          );
          fixedOrderCount++;
          
          if (fixedOrderCount % 10 === 0) {
            console.log(`      Progress: ${fixedOrderCount}/${orderChanges.length} orders...`);
          }
        }
        console.log(`   ✅ Updated ${fixedOrderCount} orders\n`);
        
        // Update references in other collections
        for (const [collName, changes] of Object.entries(referenceChanges)) {
          console.log(`   📎 Updating ${collName}...`);
          const coll = db.collection(collName);
          
          for (const change of changes) {
            await coll.updateOne(
              { _id: change._id },
              { $set: { orderId: change.newOrderId } },
              { session }
            );
            fixedReferenceCount++;
          }
          console.log(`      ✅ Updated ${changes.length} documents in ${collName}`);
        }
      });
      
      console.log(`\n✅ Successfully updated ${fixedOrderCount} orders and ${fixedReferenceCount} references\n`);
      
    } catch (err) {
      console.error('\n❌ Transaction failed:', err.message);
      console.error('   All changes have been rolled back automatically.\n');
      console.error(`   If needed, use rollback file: ${rollbackPath}\n`);
      await session.endSession();
      await mongoose.disconnect();
      process.exit(1);
    }
    
    await session.endSession();
  }

  // =========================================================================
  // STEP 9: Summary
  // =========================================================================
  console.log('\n' + '='.repeat(70));
  console.log('📊 SUMMARY');
  console.log('='.repeat(70));
  console.log(`   Orders with bad orderId: ${badOrders.length}`);
  console.log(`   Orders to fix: ${orderChanges.length}`);
  console.log(`   References to update: ${totalReferences}`);
  
  for (const [collName, docs] of Object.entries(referencesToUpdate)) {
    console.log(`      - ${collName}: ${docs.length}`);
  }
  
  if (DRY_RUN) {
    console.log('\n⚠️  This was a DRY RUN - no changes were made.');
    console.log('   Run without --dry-run to apply changes.\n');
  } else {
    console.log('\n✅ Migration complete!\n');
  }

  // Show sample of changes
  if (orderChanges.length > 0) {
    console.log('\n📋 ORDER CHANGES ' + (DRY_RUN ? '(PREVIEW)' : '(APPLIED)') + ':');
    console.log('-'.repeat(70));
    
    const samplesToShow = Math.min(10, orderChanges.length);
    for (let i = 0; i < samplesToShow; i++) {
      const change = orderChanges[i];
      console.log(`\n   ${i + 1}. ${change.customer} (${change.orderType})`);
      console.log(`      Created: ${new Date(change.createdAt).toISOString()}`);
      console.log(`      ${change.oldOrderId} → ${change.newOrderId}`);
    }
    
    if (orderChanges.length > 10) {
      console.log(`\n   ... and ${orderChanges.length - 10} more orders`);
    }
  }

  // Show reference changes
  if (totalReferences > 0) {
    console.log('\n📋 REFERENCE CHANGES ' + (DRY_RUN ? '(PREVIEW)' : '(APPLIED)') + ':');
    console.log('-'.repeat(70));
    
    for (const [collName, changes] of Object.entries(referenceChanges)) {
      console.log(`\n   ${collName}: ${changes.length} documents`);
      
      if (VERBOSE) {
        const samplesToShow = Math.min(5, changes.length);
        for (let i = 0; i < samplesToShow; i++) {
          const change = changes[i];
          console.log(`      ${change.oldOrderId} → ${change.newOrderId}`);
        }
        if (changes.length > 5) {
          console.log(`      ... and ${changes.length - 5} more`);
        }
      }
    }
  }

  console.log('\n' + '='.repeat(70) + '\n');

  // Disconnect
  await mongoose.disconnect();
  console.log('📡 Disconnected from MongoDB\n');
}

// Run the script
fixOrderIds().catch(err => {
  console.error('❌ Unhandled error:', err);
  process.exit(1);
});
