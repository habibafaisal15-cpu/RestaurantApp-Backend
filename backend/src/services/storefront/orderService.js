const db = require('../../config/database');
const { BadRequestError, NotFoundError } = require('../../errors/AppError');
const {
  generateId,
  generateTrackingToken,
  generateOrderNumber,
} = require('../../utils/helpers');
const { findBestDealForProduct } = require('../../utils/menuBuilder');
const catalogService = require('../delivery/catalogService');
const marketingDealService = require('../admin/marketingDealService');
const inventoryService = require('../admin/inventoryService');
const { findZoneById } = require('./locationService');
const smartRoutingService = require('../delivery/smartRoutingService');

async function buildMarketingPriceMap() {
  const deals = await marketingDealService.listDeals(
    { active: true, showOnCustomer: true },
    { forStorefront: true },
  );
  const map = new Map();

  for (const deal of deals) {
    if (deal.productId) {
      map.set(deal.productId, Number(deal.price));
    }
  }

  return map;
}

async function resolveUnitPrice(product, marketingPrices, catalogDeals) {
  const marketingPrice = marketingPrices.get(product.id);
  if (marketingPrice != null) {
    return marketingPrice;
  }

  const bestDeal = findBestDealForProduct(
    product.id,
    Number(product.price),
    catalogDeals,
  );
  if (bestDeal) {
    return bestDeal.deal_price;
  }

  return Number(product.price);
}

async function getNextOrderNumber(trx) {
  const result = await trx('delivery_orders').count('id as count').first();
  const count = Number(result?.count || 0) + 1;
  return generateOrderNumber(count);
}

async function createOrder(payload) {
  const zone = await findZoneById(payload.zone_id);
  let savedLineItems = [];

  const result = await db.transaction(async (trx) => {
    const productIds = [
      ...new Set(payload.items.map((i) => i.product_id).filter(Boolean)),
    ];
    const products = await trx('products')
      .whereIn('id', productIds)
      .where({ is_active: true, available_for_delivery: true });

    if (products.length !== productIds.length) {
      throw new BadRequestError('One or more products are invalid or unavailable');
    }

    const productMap = Object.fromEntries(products.map((p) => [p.id, p]));

    for (const item of payload.items) {
      const product = productMap[item.product_id];
      if (!product) {
        throw new BadRequestError('One or more products are invalid or unavailable');
      }
      if (product.in_stock === false) {
        throw new BadRequestError(`${product.name} is out of stock`);
      }
      if (
        product.track_stock &&
        Number(product.stock_qty || 0) < Number(item.quantity || 0)
      ) {
        throw new BadRequestError(`Insufficient stock for ${product.name}`);
      }
    }

    let subtotal = 0;
    const marketingPrices = await buildMarketingPriceMap();
    const catalogDeals = await catalogService.listDeals({ active_only: true });
    const lineItems = [];

    for (const item of payload.items) {
      const product = productMap[item.product_id];
      const unitPrice = await resolveUnitPrice(
        product,
        marketingPrices,
        catalogDeals,
      );
      const quantity = Number(item.quantity) || 0;
      const totalPrice = Number(unitPrice) * quantity;

      if (!Number.isFinite(totalPrice) || totalPrice < 0) {
        throw new BadRequestError(`Invalid price for ${product.name}`);
      }

      subtotal += totalPrice;
      lineItems.push({
        id: generateId(),
        product_id: product.id,
        product_name: product.name,
        quantity,
        unit_price: unitPrice,
        total_price: totalPrice,
      });
    }

    const deliveryFee = Number(zone.base_fee);
    const discount = Number(payload.discount || 0);
    const totalAmount = subtotal + deliveryFee - discount;

    if (totalAmount < 0) {
      throw new BadRequestError('Invalid order total');
    }

    const orderId = generateId();
    const trackingToken = generateTrackingToken();
    const orderNumber = await getNextOrderNumber(trx);

    // Multi-branch smart routing resolution
    let routedBranchId = zone.branch_id || 'branch_main_001';
    let routingStrategy = 'nearest';
    let routingReason = `Assigned to ${zone.zone_name || 'Main Branch'} via delivery zone`;
    let deliveryDistance = null;
    let estimatedMinutes = 35;

    if (payload.delivery_latitude != null && payload.delivery_longitude != null) {
      try {
        const routed = await smartRoutingService.routeDeliveryOrder({
          customerLatitude: payload.delivery_latitude,
          customerLongitude: payload.delivery_longitude,
          items: payload.items,
        });
        if (routed.available && routed.assignedBranchId) {
          routedBranchId = routed.assignedBranchId;
          routingStrategy = routed.routingStrategy;
          routingReason = routed.routingReason;
          deliveryDistance = routed.deliveryDistance;
          estimatedMinutes = routed.estimatedDeliveryMinutes || 35;
        }
      } catch (err) {
        console.warn('Smart delivery routing evaluation error:', err.message);
      }
    }

    const estimatedDeliveryTime = new Date(Date.now() + estimatedMinutes * 60 * 1000);

    await trx('delivery_orders').insert({
      id: orderId,
      order_number: orderNumber,
      organization_id: 'org_default_001',
      branch_id: routedBranchId,
      customer_name: payload.customer_name,
      customer_phone: payload.customer_phone,
      delivery_address: payload.delivery_address,
      delivery_instructions: payload.delivery_instructions || null,
      delivery_latitude: payload.delivery_latitude ?? null,
      delivery_longitude: payload.delivery_longitude ?? null,
      delivery_place_id: payload.delivery_place_id ?? null,
      zone_id: zone.id,
      order_status: 'New',
      tracking_token: trackingToken,
      payment_status: payload.payment_method === 'Online' ? 'Paid' : 'Pending',
      payment_method: payload.payment_method,
      subtotal,
      delivery_fee: deliveryFee,
      discount,
      total_amount: totalAmount,
      estimated_delivery_time: estimatedDeliveryTime,
      assignment_method: 'automatic',
      routing_strategy: routingStrategy,
      routing_reason: routingReason,
      delivery_distance: deliveryDistance,
      estimated_delivery_minutes: estimatedMinutes,
    });

    await trx('delivery_order_items').insert(
      lineItems.map((item) => ({ ...item, order_id: orderId })),
    );

    await trx('order_tracking_logs').insert({
      id: generateId(),
      order_id: orderId,
      status: 'New',
      set_by: payload.customer_name,
      note: 'Order placed by customer',
    });

    savedLineItems = lineItems;

    return {
      id: orderId,
      order_number: orderNumber,
      tracking_token: trackingToken,
      tracking_url: `/track/${trackingToken}`,
      order_status: 'New',
      subtotal,
      delivery_fee: deliveryFee,
      discount,
      total_amount: totalAmount,
      payment_method: payload.payment_method,
      estimated_delivery_time: estimatedDeliveryTime,
    };
  });

  try {
    await inventoryService.deductForSale(savedLineItems, {
      reason: 'Online order',
      referenceType: 'order',
      referenceId: result.id,
    });
  } catch (err) {
    console.error('Failed to deduct inventory for online order:', err.message);
  }

  return result;
}

module.exports = { createOrder };
