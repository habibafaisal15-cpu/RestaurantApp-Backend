const { v4: uuidv4 } = require('uuid');
const db = require('../../config/database');
const { NotFoundError, BadRequestError } = require('../../errors/AppError');

const DEFAULT_ORG_ID = 'org_default_001';

/**
 * List stock transfers with filtering by branch, status, or date.
 */
async function listTransfers(filters = {}) {
  let query = db('stock_transfers as st')
    .join('branches as sb', 'st.source_branch_id', 'sb.id')
    .join('branches as db_dest', 'st.destination_branch_id', 'db_dest.id')
    .join('products as p', 'st.product_id', 'p.id')
    .leftJoin('admin_users as u_create', 'st.created_by', 'u_create.id')
    .leftJoin('admin_users as u_recv', 'st.received_by', 'u_recv.id')
    .select(
      'st.id',
      'st.organization_id',
      'st.source_branch_id',
      'sb.name as source_branch_name',
      'st.destination_branch_id',
      'db_dest.name as destination_branch_name',
      'st.product_id',
      'p.name as product_name',
      'st.quantity',
      'st.status',
      'st.notes',
      'st.created_by',
      'u_create.full_name as created_by_name',
      'st.received_by',
      'u_recv.full_name as received_by_name',
      'st.created_at',
      'st.received_at'
    );

  if (filters.branchId && filters.branchId !== 'all') {
    query = query.where((b) => {
      b.where('st.source_branch_id', filters.branchId).orWhere(
        'st.destination_branch_id',
        filters.branchId
      );
    });
  }

  if (filters.status) {
    query = query.where('st.status', filters.status);
  }

  const rows = await query.orderBy('st.created_at', 'desc');
  return rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    sourceBranchId: r.source_branch_id,
    sourceBranchName: r.source_branch_name,
    destinationBranchId: r.destination_branch_id,
    destinationBranchName: r.destination_branch_name,
    productId: r.product_id,
    productName: r.product_name,
    quantity: Number(r.quantity),
    status: r.status,
    notes: r.notes,
    createdBy: r.created_by_name || r.created_by,
    receivedBy: r.received_by_name || r.received_by,
    createdAt: r.created_at,
    receivedAt: r.received_at,
  }));
}

/**
 * Create a new Stock Transfer.
 * Reserves the quantity at source branch.
 */
async function createTransfer({
  organizationId = DEFAULT_ORG_ID,
  sourceBranchId,
  destinationBranchId,
  productId,
  quantity,
  notes,
  createdBy = null,
}) {
  const qty = Number(quantity);
  if (!qty || qty <= 0) {
    throw new BadRequestError('Quantity must be greater than 0');
  }

  if (sourceBranchId === destinationBranchId) {
    throw new BadRequestError('Source and destination branches must be different');
  }

  // Verify branches
  const source = await db('branches').where({ id: sourceBranchId }).first();
  const dest = await db('branches').where({ id: destinationBranchId }).first();
  if (!source || !dest) {
    throw new NotFoundError('Invalid source or destination branch');
  }

  // Verify product
  const product = await db('products').where({ id: productId }).first();
  if (!product) {
    throw new NotFoundError('Product not found');
  }

  // Check inventory at source
  const sourceInv = await db('branch_inventory')
    .where({ branch_id: sourceBranchId, product_id: productId })
    .first();

  const availableStock = (sourceInv?.quantity || 0) - (sourceInv?.reserved_quantity || 0);
  if (availableStock < qty) {
    throw new BadRequestError(
      `Insufficient stock at ${source.name}. Available: ${availableStock}, requested: ${qty}`
    );
  }

  const transferId = uuidv4();

  // Create transfer record and reserve stock
  await db.transaction(async (trx) => {
    await trx('stock_transfers').insert({
      id: transferId,
      organization_id: organizationId,
      source_branch_id: sourceBranchId,
      destination_branch_id: destinationBranchId,
      product_id: productId,
      quantity: qty,
      status: 'pending',
      notes: notes ? notes.trim() : null,
      created_by: createdBy,
    });

    // Update reserved quantity at source branch
    await trx('branch_inventory')
      .where({ branch_id: sourceBranchId, product_id: productId })
      .increment('reserved_quantity', qty);
  });

  const created = await listTransfers({ branchId: sourceBranchId });
  return created.find((t) => t.id === transferId);
}

/**
 * Destination branch confirms receipt of stock transfer.
 * Only receiving confirms final stock movement.
 */
async function receiveTransfer(transferId, receivedBy = null) {
  const transfer = await db('stock_transfers').where({ id: transferId }).first();
  if (!transfer) {
    throw new NotFoundError('Transfer record not found');
  }

  if (transfer.status !== 'pending') {
    throw new BadRequestError(`Transfer is already ${transfer.status}`);
  }

  const { source_branch_id, destination_branch_id, product_id, quantity } = transfer;

  await db.transaction(async (trx) => {
    // 1. Decrement source branch quantity and release reserved_quantity
    await trx('branch_inventory')
      .where({ branch_id: source_branch_id, product_id })
      .decrement('quantity', quantity);

    await trx('branch_inventory')
      .where({ branch_id: source_branch_id, product_id })
      .decrement('reserved_quantity', quantity);

    // 2. Increment destination branch quantity (or create inventory row if missing)
    const destInv = await trx('branch_inventory')
      .where({ branch_id: destination_branch_id, product_id })
      .first();

    if (destInv) {
      await trx('branch_inventory')
        .where({ branch_id: destination_branch_id, product_id })
        .increment('quantity', quantity);
    } else {
      await trx('branch_inventory').insert({
        id: uuidv4(),
        branch_id: destination_branch_id,
        product_id,
        quantity,
        reserved_quantity: 0,
        reorder_level: 5,
      });
    }

    // 3. Update transfer status
    await trx('stock_transfers')
      .where({ id: transferId })
      .update({
        status: 'received',
        received_by: receivedBy,
        received_at: new Date(),
      });
  });

  const updated = await listTransfers({ branchId: destination_branch_id });
  return updated.find((t) => t.id === transferId);
}

/**
 * Reject a pending transfer.
 * Releases reserved stock at source branch.
 */
async function rejectTransfer(transferId, notes = null, actorId = null) {
  const transfer = await db('stock_transfers').where({ id: transferId }).first();
  if (!transfer) {
    throw new NotFoundError('Transfer record not found');
  }

  if (transfer.status !== 'pending') {
    throw new BadRequestError(`Transfer is already ${transfer.status}`);
  }

  const { source_branch_id, product_id, quantity } = transfer;

  await db.transaction(async (trx) => {
    // Release reserved quantity at source branch
    await trx('branch_inventory')
      .where({ branch_id: source_branch_id, product_id })
      .decrement('reserved_quantity', quantity);

    // Update transfer status
    await trx('stock_transfers')
      .where({ id: transferId })
      .update({
        status: 'rejected',
        notes: notes ? `${transfer.notes || ''} [Rejected: ${notes}]` : transfer.notes,
        received_by: actorId,
        received_at: new Date(),
      });
  });

  const updated = await listTransfers({ branchId: source_branch_id });
  return updated.find((t) => t.id === transferId);
}

module.exports = {
  listTransfers,
  createTransfer,
  receiveTransfer,
  rejectTransfer,
};
