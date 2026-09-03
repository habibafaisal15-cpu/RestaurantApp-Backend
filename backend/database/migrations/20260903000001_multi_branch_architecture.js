const { v4: uuidv4 } = require('uuid');

const DEFAULT_ORG_ID = 'org_default_001';
const DEFAULT_BRANCH_ID = 'branch_main_001';

/**
 * Multi-Branch Management & Smart Delivery Routing migration.
 * @param { import('knex').Knex } knex
 */
exports.up = async function up(knex) {
  // 1. organizations
  const hasOrganizations = await knex.schema.hasTable('organizations');
  if (!hasOrganizations) {
    await knex.schema.createTable('organizations', (table) => {
      table.string('id', 36).primary();
      table.string('name', 150).notNullable();
      table.string('timezone', 50).notNullable().defaultTo('Asia/Karachi');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
    });
  }

  // 2. branches
  const hasBranches = await knex.schema.hasTable('branches');
  if (!hasBranches) {
    await knex.schema.createTable('branches', (table) => {
      table.string('id', 36).primary();
      table
        .string('organization_id', 36)
        .notNullable()
        .references('id')
        .inTable('organizations')
        .onDelete('CASCADE');
      table.string('name', 150).notNullable();
      table.string('code', 50).notNullable();
      table.text('address').notNullable();
      table.decimal('latitude', 10, 7).notNullable().defaultTo(24.8607);
      table.decimal('longitude', 10, 7).notNullable().defaultTo(67.0011);
      table.string('phone', 50).nullable();
      table.string('manager_id', 36).nullable();
      table.string('status', 20).notNullable().defaultTo('active');
      table.jsonb('opening_hours').nullable();
      table.boolean('delivery_enabled').notNullable().defaultTo(true);
      table.integer('routing_priority').notNullable().defaultTo(1);
      table.string('routing_strategy', 50).notNullable().defaultTo('nearest');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
      table.index(['organization_id', 'status']);
    });
  }

  // 3. user_branch_assignments
  const hasUserBranchAssignments = await knex.schema.hasTable('user_branch_assignments');
  if (!hasUserBranchAssignments) {
    await knex.schema.createTable('user_branch_assignments', (table) => {
      table.string('id', 36).primary();
      table
        .string('user_id', 36)
        .notNullable()
        .references('id')
        .inTable('admin_users')
        .onDelete('CASCADE');
      table
        .string('branch_id', 36)
        .notNullable()
        .references('id')
        .inTable('branches')
        .onDelete('CASCADE');
      table.string('role_id', 50).nullable();
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.unique(['user_id', 'branch_id']);
    });
  }

  // 4. branch_delivery_zones
  const hasBranchZones = await knex.schema.hasTable('branch_delivery_zones');
  if (!hasBranchZones) {
    await knex.schema.createTable('branch_delivery_zones', (table) => {
      table.string('id', 36).primary();
      table
        .string('branch_id', 36)
        .notNullable()
        .references('id')
        .inTable('branches')
        .onDelete('CASCADE');
      table.string('name', 100).notNullable();
      table.string('type', 20).notNullable().defaultTo('radius'); // radius, polygon, both
      table.jsonb('geometry').nullable();
      table.decimal('radius_km', 8, 2).notNullable().defaultTo(10.0);
      table.decimal('delivery_fee', 10, 2).notNullable().defaultTo(0.0);
      table.decimal('minimum_order', 10, 2).notNullable().defaultTo(0.0);
      table.integer('estimated_minutes').notNullable().defaultTo(30);
      table.boolean('active').notNullable().defaultTo(true);
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.index(['branch_id', 'active']);
    });
  }

  // 5. branch_menu_items
  const hasBranchMenuItems = await knex.schema.hasTable('branch_menu_items');
  if (!hasBranchMenuItems) {
    await knex.schema.createTable('branch_menu_items', (table) => {
      table.string('id', 36).primary();
      table
        .string('branch_id', 36)
        .notNullable()
        .references('id')
        .inTable('branches')
        .onDelete('CASCADE');
      table
        .string('menu_item_id', 36)
        .notNullable()
        .references('id')
        .inTable('products')
        .onDelete('CASCADE');
      table.boolean('available').notNullable().defaultTo(true);
      table.decimal('branch_price', 10, 2).nullable();
      table.boolean('sold_out').notNullable().defaultTo(false);
      table.integer('prep_time_override').nullable();
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
      table.unique(['branch_id', 'menu_item_id']);
    });
  }

  // 6. branch_inventory
  const hasBranchInventory = await knex.schema.hasTable('branch_inventory');
  if (!hasBranchInventory) {
    await knex.schema.createTable('branch_inventory', (table) => {
      table.string('id', 36).primary();
      table
        .string('branch_id', 36)
        .notNullable()
        .references('id')
        .inTable('branches')
        .onDelete('CASCADE');
      table
        .string('product_id', 36)
        .notNullable()
        .references('id')
        .inTable('products')
        .onDelete('CASCADE');
      table.integer('quantity').notNullable().defaultTo(0);
      table.integer('reserved_quantity').notNullable().defaultTo(0);
      table.integer('reorder_level').notNullable().defaultTo(5);
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
      table.unique(['branch_id', 'product_id']);
    });
  }

  // 7. stock_transfers
  const hasStockTransfers = await knex.schema.hasTable('stock_transfers');
  if (!hasStockTransfers) {
    await knex.schema.createTable('stock_transfers', (table) => {
      table.string('id', 36).primary();
      table
        .string('organization_id', 36)
        .notNullable()
        .references('id')
        .inTable('organizations')
        .onDelete('CASCADE');
      table
        .string('source_branch_id', 36)
        .notNullable()
        .references('id')
        .inTable('branches')
        .onDelete('CASCADE');
      table
        .string('destination_branch_id', 36)
        .notNullable()
        .references('id')
        .inTable('branches')
        .onDelete('CASCADE');
      table
        .string('product_id', 36)
        .notNullable()
        .references('id')
        .inTable('products')
        .onDelete('CASCADE');
      table.integer('quantity').notNullable();
      table.string('status', 20).notNullable().defaultTo('pending'); // pending, received, rejected
      table.text('notes').nullable();
      table.string('created_by', 36).nullable();
      table.string('received_by', 36).nullable();
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('received_at').nullable();
      table.index(['source_branch_id', 'status']);
      table.index(['destination_branch_id', 'status']);
    });
  }

  // 8. order_reassignments
  const hasOrderReassignments = await knex.schema.hasTable('order_reassignments');
  if (!hasOrderReassignments) {
    await knex.schema.createTable('order_reassignments', (table) => {
      table.string('id', 36).primary();
      table
        .string('order_id', 36)
        .notNullable()
        .references('id')
        .inTable('delivery_orders')
        .onDelete('CASCADE');
      table.string('previous_branch_id', 36).nullable();
      table.string('new_branch_id', 36).notNullable();
      table.text('reason').notNullable();
      table.string('reassigned_by', 36).nullable();
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.index(['order_id', 'created_at']);
    });
  }

  // 9. alter delivery_orders
  const hasBranchIdOrder = await knex.schema.hasColumn('delivery_orders', 'branch_id');
  if (!hasBranchIdOrder) {
    await knex.schema.alterTable('delivery_orders', (table) => {
      table.string('organization_id', 36).nullable();
      table.string('branch_id', 36).nullable();
      table.string('assignment_method', 20).notNullable().defaultTo('automatic');
      table.string('routing_strategy', 50).nullable();
      table.text('routing_reason').nullable();
      table.decimal('delivery_distance', 8, 2).nullable();
      table.integer('estimated_delivery_minutes').nullable();
      table.index(['branch_id', 'order_status']);
    });
  }

  // 10. alter delivery_zones to support branch_id
  const hasBranchIdZone = await knex.schema.hasColumn('delivery_zones', 'branch_id');
  if (!hasBranchIdZone) {
    await knex.schema.alterTable('delivery_zones', (table) => {
      table.string('branch_id', 36).nullable();
    });
  }

  // 11. Data Migration & Backfill
  // Organization
  const existingOrg = await knex('organizations').where({ id: DEFAULT_ORG_ID }).first();
  if (!existingOrg) {
    await knex('organizations').insert({
      id: DEFAULT_ORG_ID,
      name: 'Loops Restaurant Group',
      timezone: 'Asia/Karachi',
    });
  }

  // Branch
  const existingBranch = await knex('branches').where({ id: DEFAULT_BRANCH_ID }).first();
  if (!existingBranch) {
    const defaultHours = {
      monday: { open: '09:00', close: '23:30', closed: false },
      tuesday: { open: '09:00', close: '23:30', closed: false },
      wednesday: { open: '09:00', close: '23:30', closed: false },
      thursday: { open: '09:00', close: '23:30', closed: false },
      friday: { open: '09:00', close: '00:30', closed: false },
      saturday: { open: '09:00', close: '00:30', closed: false },
      sunday: { open: '09:00', close: '23:00', closed: false },
    };

    await knex('branches').insert({
      id: DEFAULT_BRANCH_ID,
      organization_id: DEFAULT_ORG_ID,
      name: 'Main Branch',
      code: 'MB-01',
      address: 'Block 5, Clifton, Karachi',
      latitude: 24.8138,
      longitude: 67.0299,
      phone: '+92 21 34567890',
      status: 'active',
      opening_hours: JSON.stringify(defaultHours),
      delivery_enabled: true,
      routing_priority: 1,
      routing_strategy: 'nearest',
    });
  }

  // Link existing delivery_zones to Main Branch
  await knex('delivery_zones')
    .whereNull('branch_id')
    .update({ branch_id: DEFAULT_BRANCH_ID });

  // Create default branch_delivery_zones entry
  const existingBranchZone = await knex('branch_delivery_zones')
    .where({ branch_id: DEFAULT_BRANCH_ID })
    .first();
  if (!existingBranchZone) {
    await knex('branch_delivery_zones').insert({
      id: uuidv4(),
      branch_id: DEFAULT_BRANCH_ID,
      name: 'Standard Coverage (15km)',
      type: 'radius',
      radius_km: 15.0,
      delivery_fee: 150.0,
      minimum_order: 500.0,
      estimated_minutes: 35,
      active: true,
    });
  }

  // Backfill delivery_orders
  await knex('delivery_orders')
    .whereNull('branch_id')
    .update({
      branch_id: DEFAULT_BRANCH_ID,
      organization_id: DEFAULT_ORG_ID,
      assignment_method: 'automatic',
      routing_strategy: 'nearest',
      routing_reason: 'Default branch migration backfill',
    });

  // Backfill branch_inventory from products
  const products = await knex('products').select('id', 'stock_qty', 'low_stock_threshold');
  for (const prod of products) {
    const invExists = await knex('branch_inventory')
      .where({ branch_id: DEFAULT_BRANCH_ID, product_id: prod.id })
      .first();
    if (!invExists) {
      await knex('branch_inventory').insert({
        id: uuidv4(),
        branch_id: DEFAULT_BRANCH_ID,
        product_id: prod.id,
        quantity: prod.stock_qty || 0,
        reserved_quantity: 0,
        reorder_level: prod.low_stock_threshold || 5,
      });
    }
  }

  // Backfill user branch assignment for existing admins
  const admins = await knex('admin_users').select('id');
  for (const admin of admins) {
    const assignExists = await knex('user_branch_assignments')
      .where({ user_id: admin.id, branch_id: DEFAULT_BRANCH_ID })
      .first();
    if (!assignExists) {
      await knex('user_branch_assignments').insert({
        id: uuidv4(),
        user_id: admin.id,
        branch_id: DEFAULT_BRANCH_ID,
        role_id: 'admin',
      });
    }
  }
};

/**
 * @param { import('knex').Knex } knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('order_reassignments');
  await knex.schema.dropTableIfExists('stock_transfers');
  await knex.schema.dropTableIfExists('branch_inventory');
  await knex.schema.dropTableIfExists('branch_menu_items');
  await knex.schema.dropTableIfExists('branch_delivery_zones');
  await knex.schema.dropTableIfExists('user_branch_assignments');
  await knex.schema.dropTableIfExists('branches');
  await knex.schema.dropTableIfExists('organizations');
};
