const db = require('../../config/database');

/**
 * Calculate Haversine distance in kilometers between two lat/lng points.
 */
function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Ray-casting algorithm to test if a point is inside a polygon.
 * @param {[number, number]} point [lat, lng]
 * @param {Array<[number, number]>} vs Array of [lat, lng] vertices
 */
function pointInPolygon(point, vs) {
  if (!vs || !Array.isArray(vs) || vs.length < 3) return false;
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i][0];
    const yi = vs[i][1];
    const xj = vs[j][0];
    const yj = vs[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Check whether a branch is open for orders at a given time.
 */
function isBranchOpenNow(branch, now = new Date()) {
  let hours = branch.opening_hours;
  if (!hours) return true;
  if (typeof hours === 'string') {
    try {
      hours = JSON.parse(hours);
    } catch {
      return true;
    }
  }

  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayKey = days[now.getDay()];
  const schedule = hours[dayKey];
  if (!schedule) return true;
  if (schedule.closed) return false;

  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [openH, openM] = (schedule.open || '00:00').split(':').map(Number);
  const [closeH, closeM] = (schedule.close || '23:59').split(':').map(Number);
  const startMin = openH * 60 + openM;
  let endMin = closeH * 60 + closeM;
  if (endMin < startMin) {
    // Overnight hours (e.g. 11:00 to 02:00)
    return currentMinutes >= startMin || currentMinutes <= endMin;
  }
  return currentMinutes >= startMin && currentMinutes <= endMin;
}

/**
 * Checks whether a branch can fulfill all items in the cart.
 */
async function checkBranchItemAvailability(branchId, items = []) {
  if (!items || items.length === 0) {
    return { canFulfill: true, missingItems: [] };
  }

  const productIds = items
    .map((item) => item.product_id || item.productId || item.id)
    .filter(Boolean);

  if (productIds.length === 0) {
    return { canFulfill: true, missingItems: [] };
  }

  // 1. Check global catalog status
  const catalogProducts = await db('products')
    .whereIn('id', productIds)
    .select('id', 'name', 'in_stock', 'available_for_delivery', 'is_active', 'track_stock');

  const catalogMap = new Map(catalogProducts.map((p) => [p.id, p]));

  // 2. Check branch menu item overrides
  const branchOverrides = await db('branch_menu_items')
    .where({ branch_id: branchId })
    .whereIn('menu_item_id', productIds)
    .select('menu_item_id', 'available', 'sold_out');

  const overrideMap = new Map(branchOverrides.map((o) => [o.menu_item_id, o]));

  // 3. Check branch inventory for items with stock tracking
  const branchStockRows = await db('branch_inventory')
    .where({ branch_id: branchId })
    .whereIn('product_id', productIds)
    .select('product_id', 'quantity', 'reserved_quantity');

  const stockMap = new Map(branchStockRows.map((s) => [s.product_id, (s.quantity || 0) - (s.reserved_quantity || 0)]));

  const missingItems = [];

  for (const item of items) {
    const pId = item.product_id || item.productId || item.id;
    const reqQty = Number(item.quantity) || 1;
    const prod = catalogMap.get(pId);

    if (!prod || prod.is_active === false || prod.available_for_delivery === false || prod.in_stock === false) {
      missingItems.push({ id: pId, name: prod ? prod.name : 'Unknown item', reason: 'Unavailable globally' });
      continue;
    }

    const override = overrideMap.get(pId);
    if (override) {
      if (override.available === false || override.sold_out === true) {
        missingItems.push({ id: pId, name: prod.name, reason: 'Sold out at branch' });
        continue;
      }
    }

    if (prod.track_stock) {
      const availStock = stockMap.get(pId) ?? 0;
      if (availStock < reqQty) {
        missingItems.push({ id: pId, name: prod.name, reason: `Insufficient stock (${availStock} left)` });
        continue;
      }
    }
  }

  return {
    canFulfill: missingItems.length === 0,
    missingItems,
  };
}

/**
 * Evaluate smart routing for a given customer delivery location and cart.
 *
 * Implements Section 15 & 16:
 * Coverage -> Branch availability -> Complete item availability -> Delivery capacity -> Fastest/nearest branch.
 */
async function routeDeliveryOrder({
  organizationId,
  customerLatitude,
  customerLongitude,
  items = [],
  preferredStrategy,
}) {
  const lat = Number(customerLatitude);
  const lng = Number(customerLongitude);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      available: false,
      message: 'Valid customer coordinates (latitude and longitude) are required for delivery routing.',
      eligibleBranches: [],
    };
  }

  // 1. Load active branches in the organization
  let branchQuery = db('branches').where({ status: 'active', delivery_enabled: true });
  if (organizationId) {
    branchQuery = branchQuery.andWhere({ organization_id: organizationId });
  }
  const activeBranches = await branchQuery;

  if (!activeBranches || activeBranches.length === 0) {
    return {
      available: false,
      message: 'No active delivery branches available.',
      eligibleBranches: [],
    };
  }

  // 2. Load branch delivery zones
  const branchIds = activeBranches.map((b) => b.id);
  const allZones = await db('branch_delivery_zones')
    .whereIn('branch_id', branchIds)
    .andWhere({ active: true });

  const zonesByBranch = new Map();
  for (const z of allZones) {
    if (!zonesByBranch.has(z.branch_id)) zonesByBranch.set(z.branch_id, []);
    zonesByBranch.get(z.branch_id).push(z);
  }

  // Also include legacy delivery_zones table if assigned to a branch
  const legacyZones = await db('delivery_zones')
    .whereIn('branch_id', branchIds)
    .andWhere({ is_active: true });
  for (const lz of legacyZones) {
    if (!zonesByBranch.has(lz.branch_id)) zonesByBranch.set(lz.branch_id, []);
    let radius = 10;
    let coords = null;
    if (lz.service_area) {
      const sa = typeof lz.service_area === 'string' ? JSON.parse(lz.service_area) : lz.service_area;
      radius = sa.radius_km || 10;
      coords = sa.coordinates || null;
    }
    zonesByBranch.get(lz.branch_id).push({
      id: lz.id,
      branch_id: lz.branch_id,
      name: lz.zone_name,
      type: coords ? 'polygon' : 'radius',
      radius_km: radius,
      delivery_fee: Number(lz.base_fee) || 0,
      estimated_minutes: parseInt(lz.estimated_time, 10) || 30,
      geometry: coords,
      active: true,
    });
  }

  // 3. Evaluate each branch candidate
  const candidates = [];
  const rejectionReasons = [];

  for (const branch of activeBranches) {
    // A. Check open hours
    if (!isBranchOpenNow(branch)) {
      rejectionReasons.push({ branchId: branch.id, branchName: branch.name, reason: 'Branch currently closed' });
      continue;
    }

    // B. Check location coverage
    const branchLat = Number(branch.latitude);
    const branchLng = Number(branch.longitude);
    const distanceKm = calculateDistanceKm(branchLat, branchLng, lat, lng);
    const zones = zonesByBranch.get(branch.id) || [];

    let matchedZone = null;
    for (const zone of zones) {
      if (zone.type === 'radius') {
        const maxRadius = Number(zone.radius_km) || 10.0;
        if (distanceKm <= maxRadius) {
          matchedZone = zone;
          break;
        }
      } else if (zone.type === 'polygon' && zone.geometry) {
        let polygonCoords = zone.geometry;
        if (polygonCoords.coordinates && Array.isArray(polygonCoords.coordinates[0])) {
          // GeoJSON format [lng, lat] -> convert to [lat, lng]
          polygonCoords = polygonCoords.coordinates[0].map(([pLng, pLat]) => [pLat, pLng]);
        }
        if (Array.isArray(polygonCoords) && pointInPolygon([lat, lng], polygonCoords)) {
          matchedZone = zone;
          break;
        }
      } else if (zone.type === 'both') {
        const maxRadius = Number(zone.radius_km) || 10.0;
        if (distanceKm <= maxRadius) {
          matchedZone = zone;
          break;
        }
        if (zone.geometry && pointInPolygon([lat, lng], zone.geometry)) {
          matchedZone = zone;
          break;
        }
      }
    }

    // Fallback: if no explicit zone configured for branch, default to 15km branch radius
    if (!matchedZone && zones.length === 0 && distanceKm <= 15.0) {
      matchedZone = {
        id: `default_zone_${branch.id}`,
        branch_id: branch.id,
        name: 'Default Radius Zone',
        type: 'radius',
        radius_km: 15.0,
        delivery_fee: 150.0,
        minimum_order: 0,
        estimated_minutes: Math.max(25, Math.round(distanceKm * 4 + 15)),
        active: true,
      };
    }

    if (!matchedZone) {
      rejectionReasons.push({
        branchId: branch.id,
        branchName: branch.name,
        reason: `Customer location not covered (distance ${distanceKm} km)`,
      });
      continue;
    }

    // C. Check item availability
    const { canFulfill, missingItems } = await checkBranchItemAvailability(branch.id, items);
    if (!canFulfill) {
      const missingList = missingItems.map((m) => m.name).join(', ');
      rejectionReasons.push({
        branchId: branch.id,
        branchName: branch.name,
        reason: `Items unavailable at branch: ${missingList}`,
      });
      continue;
    }

    // D. Calculate metrics & ETA
    const prepMinutes = 15;
    const transitMinutes = Math.max(10, Math.round(distanceKm * 3.5));
    const estimatedMinutes = matchedZone.estimated_minutes || (prepMinutes + transitMinutes);
    const fee = Number(matchedZone.delivery_fee) || 0;

    // E. Current order load (active orders in preparing/accepted)
    const activeOrdersCount = await db('delivery_orders')
      .where({ branch_id: branch.id })
      .whereIn('order_status', ['New', 'Accepted', 'Preparing', 'Order Prepared'])
      .count('* as count')
      .first();
    const currentLoad = Number(activeOrdersCount?.count || 0);

    candidates.push({
      branchId: branch.id,
      branchName: branch.name,
      branchCode: branch.code,
      branchAddress: branch.address,
      distanceKm,
      deliveryZoneId: matchedZone.id,
      deliveryZoneName: matchedZone.name,
      deliveryFee: fee,
      minimumOrder: Number(matchedZone.minimum_order) || 0,
      estimatedDeliveryMinutes: estimatedMinutes,
      currentLoad,
      priority: branch.routing_priority || 1,
      routingStrategy: branch.routing_strategy || 'nearest',
    });
  }

  if (candidates.length === 0) {
    return {
      available: false,
      message: 'Sorry, we currently do not deliver to this location.',
      rejectionReasons,
      eligibleBranches: [],
    };
  }

  // 4. Select winning branch using chosen routing strategy
  const strategy = preferredStrategy || candidates[0].routingStrategy || 'nearest';

  let winner = candidates[0];
  if (strategy === 'fastest') {
    winner = [...candidates].sort((a, b) => a.estimatedDeliveryMinutes - b.estimatedDeliveryMinutes || a.distanceKm - b.distanceKm)[0];
  } else if (strategy === 'lowest_fee') {
    winner = [...candidates].sort((a, b) => a.deliveryFee - b.deliveryFee || a.distanceKm - b.distanceKm)[0];
  } else if (strategy === 'lowest_load') {
    winner = [...candidates].sort((a, b) => a.currentLoad - b.currentLoad || a.distanceKm - b.distanceKm)[0];
  } else if (strategy === 'priority') {
    winner = [...candidates].sort((a, b) => a.priority - b.priority || a.distanceKm - b.distanceKm)[0];
  } else if (strategy === 'smart') {
    // Smart score: weighted combo of distance, eta, load, and priority
    const scoreCandidate = (c) => {
      return (
        c.distanceKm * 2.0 +
        c.estimatedDeliveryMinutes * 1.5 +
        c.currentLoad * 3.0 +
        c.priority * 1.0 +
        c.deliveryFee * 0.05
      );
    };
    winner = [...candidates].sort((a, b) => scoreCandidate(a) - scoreCandidate(b))[0];
  } else {
    // Default: 'nearest'
    winner = [...candidates].sort((a, b) => a.distanceKm - b.distanceKm || a.estimatedDeliveryMinutes - b.estimatedDeliveryMinutes)[0];
  }

  const reason = `Automatically assigned to ${winner.branchName}: location covered (${winner.distanceKm} km), branch open, all items available, lowest eligible ${strategy === 'fastest' ? 'ETA' : strategy === 'lowest_fee' ? 'fee' : 'distance'}.`;

  return {
    available: true,
    assignedBranchId: winner.branchId,
    assignedBranchName: winner.branchName,
    branchCode: winner.branchCode,
    branchAddress: winner.branchAddress,
    deliveryZoneId: winner.deliveryZoneId,
    deliveryZoneName: winner.deliveryZoneName,
    deliveryDistance: winner.distanceKm,
    deliveryFee: winner.deliveryFee,
    minimumOrder: winner.minimumOrder,
    estimatedDeliveryMinutes: winner.estimatedDeliveryMinutes,
    routingMethod: 'automatic',
    routingStrategy: strategy,
    routingReason: reason,
    eligibleBranches: candidates,
  };
}

module.exports = {
  calculateDistanceKm,
  pointInPolygon,
  isBranchOpenNow,
  checkBranchItemAvailability,
  routeDeliveryOrder,
};
