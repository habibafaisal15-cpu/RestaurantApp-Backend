const { v4: uuidv4 } = require('uuid');
const db = require('../../config/database');
const { NotFoundError, BadRequestError } = require('../../errors/AppError');
const { generateId } = require('../../utils/helpers');

const DEFAULT_ORG_ID = 'org_default_001';

/**
 * List branches for organization with performance summaries.
 */
async function listBranches(organizationId, user = null) {
  const orgId = organizationId || DEFAULT_ORG_ID;
  let query = db('branches').where({ organization_id: orgId });

  // If user is restricted to specific branch assignments
  if (user && user.role && !['admin', 'super-admin', 'owner'].includes(user.role)) {
    const assignments = await db('user_branch_assignments')
      .where({ user_id: user.id })
      .select('branch_id');
    const branchIds = assignments.map((a) => a.branch_id);
    if (branchIds.length > 0) {
      query = query.whereIn('id', branchIds);
    }
  }

  const branches = await query.orderBy('created_at', 'asc');

  // Compute today's performance stats for each branch
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const stats = await db('delivery_orders')
    .where('order_time', '>=', startOfDay)
    .groupBy('branch_id')
    .select(
      'branch_id',
      db.raw('COUNT(id) as total_orders'),
      db.raw('COALESCE(SUM(total_amount), 0) as total_revenue')
    );

  const statsMap = new Map(
    stats.map((s) => [s.branch_id, { orders: Number(s.total_orders), revenue: Number(s.total_revenue) }])
  );

  // Staff count per branch
  const staffCounts = await db('user_branch_assignments')
    .groupBy('branch_id')
    .select('branch_id', db.raw('COUNT(user_id) as staff_count'));

  const staffMap = new Map(staffCounts.map((sc) => [sc.branch_id, Number(sc.staff_count)]));

  // Delivery zones count per branch
  const zoneCounts = await db('branch_delivery_zones')
    .where({ active: true })
    .groupBy('branch_id')
    .select('branch_id', db.raw('COUNT(id) as zone_count'));

  const zoneMap = new Map(zoneCounts.map((zc) => [zc.branch_id, Number(zc.zone_count)]));

  return branches.map((b) => {
    const bStats = statsMap.get(b.id) || { orders: 0, revenue: 0 };
    return {
      id: b.id,
      organization_id: b.organization_id,
      name: b.name,
      code: b.code,
      address: b.address,
      latitude: Number(b.latitude),
      longitude: Number(b.longitude),
      phone: b.phone,
      manager_id: b.manager_id,
      status: b.status,
      opening_hours: typeof b.opening_hours === 'string' ? JSON.parse(b.opening_hours) : b.opening_hours,
      delivery_enabled: Boolean(b.delivery_enabled),
      routing_priority: Number(b.routing_priority),
      routing_strategy: b.routing_strategy,
      created_at: b.created_at,
      updated_at: b.updated_at,
      todayRevenue: bStats.revenue,
      todayOrders: bStats.orders,
      staffCount: staffMap.get(b.id) || 0,
      activeZonesCount: zoneMap.get(b.id) || 0,
    };
  });
}

/**
 * Get branch by ID with delivery zones and manager details.
 */
async function getBranchById(branchId) {
  const branch = await db('branches').where({ id: branchId }).first();
  if (!branch) {
    throw new NotFoundError('Branch not found');
  }

  const zones = await db('branch_delivery_zones')
    .where({ branch_id: branchId })
    .orderBy('created_at', 'asc');

  let manager = null;
  if (branch.manager_id) {
    manager = await db('admin_users')
      .where({ id: branch.manager_id })
      .select('id', 'full_name', 'email', 'role')
      .first();
  }

  const staffAssignments = await db('user_branch_assignments as uba')
    .join('admin_users as u', 'uba.user_id', 'u.id')
    .where('uba.branch_id', branchId)
    .select('u.id', 'u.full_name', 'u.email', 'u.role', 'uba.created_at');

  return {
    ...branch,
    latitude: Number(branch.latitude),
    longitude: Number(branch.longitude),
    opening_hours: typeof branch.opening_hours === 'string' ? JSON.parse(branch.opening_hours) : branch.opening_hours,
    delivery_zones: zones.map((z) => ({
      ...z,
      radius_km: Number(z.radius_km),
      delivery_fee: Number(z.delivery_fee),
      minimum_order: Number(z.minimum_order),
      geometry: typeof z.geometry === 'string' ? JSON.parse(z.geometry) : z.geometry,
    })),
    manager,
    staff: staffAssignments,
  };
}

/**
 * Create a new branch (Step 1, 2 & 3 of Add Branch Wizard).
 */
async function createBranch(payload, organizationId = DEFAULT_ORG_ID) {
  const {
    name,
    code,
    address,
    latitude,
    longitude,
    phone,
    manager_id,
    opening_hours,
    delivery_enabled = true,
    routing_priority = 1,
    routing_strategy = 'nearest',
    setup_method = 'scratch', // 'scratch' or 'copy'
    source_branch_id,
    copy_settings = {},
    delivery_coverage, // optional initial radius or zone
  } = payload;

  if (!name || !address) {
    throw new BadRequestError('Branch name and address are required');
  }

  const branchId = generateId();
  const branchCode = (code || name.slice(0, 3).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100)).trim();

  // Verify code uniqueness in organization
  const codeExists = await db('branches')
    .where({ organization_id: organizationId, code: branchCode })
    .first();
  if (codeExists) {
    throw new BadRequestError(`Branch code "${branchCode}" is already in use`);
  }

  const defaultHours = {
    monday: { open: '09:00', close: '23:30', closed: false },
    tuesday: { open: '09:00', close: '23:30', closed: false },
    wednesday: { open: '09:00', close: '23:30', closed: false },
    thursday: { open: '09:00', close: '23:30', closed: false },
    friday: { open: '09:00', close: '00:30', closed: false },
    saturday: { open: '09:00', close: '00:30', closed: false },
    sunday: { open: '09:00', close: '23:00', closed: false },
  };

  const newBranchRow = {
    id: branchId,
    organization_id: organizationId,
    name: name.trim(),
    code: branchCode,
    address: address.trim(),
    latitude: Number(latitude) || 24.8607,
    longitude: Number(longitude) || 67.0011,
    phone: phone ? phone.trim() : null,
    manager_id: manager_id || null,
    status: 'active',
    opening_hours: JSON.stringify(opening_hours || defaultHours),
    delivery_enabled: Boolean(delivery_enabled),
    routing_priority: Number(routing_priority) || 1,
    routing_strategy: routing_strategy || 'nearest',
  };

  await db('branches').insert(newBranchRow);

  // Setup delivery coverage
  const radiusKm = delivery_coverage?.radius_km ? Number(delivery_coverage.radius_km) : 10.0;
  const fee = delivery_coverage?.delivery_fee ? Number(delivery_coverage.delivery_fee) : 150.0;
  const minOrder = delivery_coverage?.minimum_order ? Number(delivery_coverage.minimum_order) : 500.0;
  const eta = delivery_coverage?.estimated_minutes ? Number(delivery_coverage.estimated_minutes) : 35;

  await db('branch_delivery_zones').insert({
    id: uuidv4(),
    branch_id: branchId,
    name: `${name} Standard Radius (${radiusKm} km)`,
    type: delivery_coverage?.type || 'radius',
    geometry: delivery_coverage?.geometry ? JSON.stringify(delivery_coverage.geometry) : null,
    radius_km: radiusKm,
    delivery_fee: fee,
    minimum_order: minOrder,
    estimated_minutes: eta,
    active: true,
  });

  // Backfill branch_inventory with existing products so catalog works immediately
  const allProducts = await db('products').select('id', 'stock_qty', 'low_stock_threshold');
  for (const prod of allProducts) {
    await db('branch_inventory').insert({
      id: uuidv4(),
      branch_id: branchId,
      product_id: prod.id,
      quantity: setup_method === 'copy' && copy_settings.inventory ? prod.stock_qty || 0 : 0,
      reserved_quantity: 0,
      reorder_level: prod.low_stock_threshold || 5,
    });
  }

  // Handle Copy Configuration from source branch
  if (setup_method === 'copy' && source_branch_id) {
    await duplicateSettings(branchId, source_branch_id, copy_settings);
  }

  return getBranchById(branchId);
}

/**
 * Update branch details.
 */
async function updateBranch(branchId, payload) {
  const branch = await db('branches').where({ id: branchId }).first();
  if (!branch) {
    throw new NotFoundError('Branch not found');
  }

  const updates = {};
  if (payload.name != null) updates.name = String(payload.name).trim();
  if (payload.code != null) {
    const code = String(payload.code).trim();
    const conflict = await db('branches')
      .where({ code })
      .whereNot({ id: branchId })
      .first();
    if (conflict) {
      throw new BadRequestError(`Branch code "${code}" already exists`);
    }
    updates.code = code;
  }
  if (payload.address != null) updates.address = String(payload.address).trim();
  if (payload.latitude != null) updates.latitude = Number(payload.latitude);
  if (payload.longitude != null) updates.longitude = Number(payload.longitude);
  if (payload.phone != null) updates.phone = payload.phone ? String(payload.phone).trim() : null;
  if (payload.manager_id !== undefined) updates.manager_id = payload.manager_id || null;
  if (payload.status != null) updates.status = payload.status; // 'active', 'inactive', 'paused'
  if (payload.opening_hours != null) {
    updates.opening_hours = typeof payload.opening_hours === 'string'
      ? payload.opening_hours
      : JSON.stringify(payload.opening_hours);
  }
  if (payload.delivery_enabled !== undefined) updates.delivery_enabled = Boolean(payload.delivery_enabled);
  if (payload.routing_priority != null) updates.routing_priority = Number(payload.routing_priority);
  if (payload.routing_strategy != null) updates.routing_strategy = payload.routing_strategy;
  updates.updated_at = new Date();

  await db('branches').where({ id: branchId }).update(updates);
  return getBranchById(branchId);
}

/**
 * Duplicate settings from source branch (Step 3 Setup Method).
 */
async function duplicateSettings(targetBranchId, sourceBranchId, config = {}) {
  const source = await db('branches').where({ id: sourceBranchId }).first();
  if (!source) throw new NotFoundError('Source branch not found');

  // 1. Copy opening hours
  if (config.opening_hours) {
    await db('branches')
      .where({ id: targetBranchId })
      .update({ opening_hours: source.opening_hours });
  }

  // 2. Copy branch delivery zones
  if (config.delivery_settings) {
    const sourceZones = await db('branch_delivery_zones')
      .where({ branch_id: sourceBranchId })
      .select('*');

    for (const z of sourceZones) {
      await db('branch_delivery_zones').insert({
        id: uuidv4(),
        branch_id: targetBranchId,
        name: `${z.name} (Copy)`,
        type: z.type,
        geometry: z.geometry,
        radius_km: z.radius_km,
        delivery_fee: z.delivery_fee,
        minimum_order: z.minimum_order,
        estimated_minutes: z.estimated_minutes,
        active: z.active,
      });
    }
  }

  // 3. Copy menu item overrides / prices
  if (config.prices || config.menu) {
    const sourceOverrides = await db('branch_menu_items')
      .where({ branch_id: sourceBranchId })
      .select('*');

    for (const o of sourceOverrides) {
      const exists = await db('branch_menu_items')
        .where({ branch_id: targetBranchId, menu_item_id: o.menu_item_id })
        .first();

      if (exists) {
        await db('branch_menu_items')
          .where({ id: exists.id })
          .update({
            available: o.available,
            branch_price: config.prices ? o.branch_price : exists.branch_price,
            sold_out: o.sold_out,
            prep_time_override: o.prep_time_override,
          });
      } else {
        await db('branch_menu_items').insert({
          id: uuidv4(),
          branch_id: targetBranchId,
          menu_item_id: o.menu_item_id,
          available: o.available,
          branch_price: config.prices ? o.branch_price : null,
          sold_out: o.sold_out,
          prep_time_override: o.prep_time_override,
        });
      }
    }
  }

  return { success: true, message: 'Settings copied successfully' };
}

/**
 * Branch Delivery Zones CRUD.
 */
async function listBranchZones(branchId) {
  const zones = await db('branch_delivery_zones')
    .where({ branch_id: branchId })
    .orderBy('created_at', 'asc');

  return zones.map((z) => ({
    ...z,
    radius_km: Number(z.radius_km),
    delivery_fee: Number(z.delivery_fee),
    minimum_order: Number(z.minimum_order),
    geometry: typeof z.geometry === 'string' ? JSON.parse(z.geometry) : z.geometry,
  }));
}

async function createBranchZone(branchId, payload) {
  const branch = await db('branches').where({ id: branchId }).first();
  if (!branch) throw new NotFoundError('Branch not found');

  const zoneId = uuidv4();
  await db('branch_delivery_zones').insert({
    id: zoneId,
    branch_id: branchId,
    name: (payload.name || 'Delivery Zone').trim(),
    type: payload.type || 'radius',
    geometry: payload.geometry ? JSON.stringify(payload.geometry) : null,
    radius_km: Number(payload.radius_km) || 10.0,
    delivery_fee: Number(payload.delivery_fee) || 0.0,
    minimum_order: Number(payload.minimum_order) || 0.0,
    estimated_minutes: Number(payload.estimated_minutes) || 30,
    active: payload.active !== false,
  });

  return db('branch_delivery_zones').where({ id: zoneId }).first();
}

async function updateBranchZone(zoneId, payload) {
  const zone = await db('branch_delivery_zones').where({ id: zoneId }).first();
  if (!zone) throw new NotFoundError('Delivery zone not found');

  const updates = {};
  if (payload.name != null) updates.name = String(payload.name).trim();
  if (payload.type != null) updates.type = payload.type;
  if (payload.geometry !== undefined) {
    updates.geometry = payload.geometry ? JSON.stringify(payload.geometry) : null;
  }
  if (payload.radius_km != null) updates.radius_km = Number(payload.radius_km);
  if (payload.delivery_fee != null) updates.delivery_fee = Number(payload.delivery_fee);
  if (payload.minimum_order != null) updates.minimum_order = Number(payload.minimum_order);
  if (payload.estimated_minutes != null) updates.estimated_minutes = Number(payload.estimated_minutes);
  if (payload.active !== undefined) updates.active = Boolean(payload.active);

  await db('branch_delivery_zones').where({ id: zoneId }).update(updates);
  return db('branch_delivery_zones').where({ id: zoneId }).first();
}

async function deleteBranchZone(zoneId) {
  const deleted = await db('branch_delivery_zones').where({ id: zoneId }).del();
  if (!deleted) throw new NotFoundError('Delivery zone not found');
  return { success: true };
}

/**
 * Branch Menu Overrides.
 */
async function getBranchMenuOverrides(branchId) {
  const items = await db('products as p')
    .leftJoin('branch_menu_items as bmi', function () {
      this.on('p.id', '=', 'bmi.menu_item_id').andOn('bmi.branch_id', '=', db.raw('?', [branchId]));
    })
    .select(
      'p.id',
      'p.name',
      'p.price as global_price',
      'p.is_active as global_active',
      'bmi.id as override_id',
      'bmi.available',
      'bmi.branch_price',
      'bmi.sold_out',
      'bmi.prep_time_override'
    );

  return items.map((item) => ({
    id: item.id,
    name: item.name,
    global_price: Number(item.global_price),
    available: item.available !== null ? Boolean(item.available) : Boolean(item.global_active),
    branch_price: item.branch_price !== null ? Number(item.branch_price) : Number(item.global_price),
    sold_out: Boolean(item.sold_out),
    prep_time_override: item.prep_time_override,
    has_override: Boolean(item.override_id),
  }));
}

async function updateBranchMenuItem(branchId, menuItemId, payload) {
  const existing = await db('branch_menu_items')
    .where({ branch_id: branchId, menu_item_id: menuItemId })
    .first();

  const data = {
    branch_id: branchId,
    menu_item_id: menuItemId,
    available: payload.available !== undefined ? Boolean(payload.available) : existing?.available ?? true,
    branch_price: payload.branch_price !== undefined ? (payload.branch_price ? Number(payload.branch_price) : null) : existing?.branch_price,
    sold_out: payload.sold_out !== undefined ? Boolean(payload.sold_out) : existing?.sold_out ?? false,
    prep_time_override: payload.prep_time_override !== undefined ? payload.prep_time_override : existing?.prep_time_override,
    updated_at: new Date(),
  };

  if (existing) {
    await db('branch_menu_items').where({ id: existing.id }).update(data);
  } else {
    data.id = uuidv4();
    await db('branch_menu_items').insert(data);
  }

  return db('branch_menu_items').where({ branch_id: branchId, menu_item_id: menuItemId }).first();
}

/**
 * Manual Branch Reassignment with Audit Log (Section 20).
 */
async function reassignOrderBranch(orderId, newBranchId, reason, actorId = null) {
  if (!reason || !reason.trim()) {
    throw new BadRequestError('A reason is required when reassigning fulfillment branch');
  }

  const order = await db('delivery_orders').where({ id: orderId }).first();
  if (!order) throw new NotFoundError('Order not found');

  if (['Delivered', 'Cancelled', 'Rejected'].includes(order.order_status)) {
    throw new BadRequestError(`Cannot reassign order in ${order.order_status} status`);
  }

  const newBranch = await db('branches').where({ id: newBranchId }).first();
  if (!newBranch) throw new NotFoundError('Target branch not found');

  const prevBranchId = order.branch_id;

  // Insert audit record
  await db('order_reassignments').insert({
    id: uuidv4(),
    order_id: orderId,
    previous_branch_id: prevBranchId,
    new_branch_id: newBranchId,
    reason: reason.trim(),
    reassigned_by: actorId,
  });

  // Update order
  await db('delivery_orders').where({ id: orderId }).update({
    branch_id: newBranchId,
    assignment_method: 'manual',
    routing_reason: `Manually reassigned to ${newBranch.name}: ${reason.trim()}`,
  });

  return {
    success: true,
    orderId,
    previousBranchId: prevBranchId,
    newBranchId,
    newBranchName: newBranch.name,
    reason: reason.trim(),
  };
}

module.exports = {
  listBranches,
  getBranchById,
  createBranch,
  updateBranch,
  duplicateSettings,
  listBranchZones,
  createBranchZone,
  updateBranchZone,
  deleteBranchZone,
  getBranchMenuOverrides,
  updateBranchMenuItem,
  reassignOrderBranch,
};
