const branchService = require('../../services/delivery/branchService');
const smartRoutingService = require('../../services/delivery/smartRoutingService');
const stockTransferService = require('../../services/admin/stockTransferService');
const { asyncHandler } = require('../../utils/asyncHandler');

// --- Branch Management ---
const listBranches = asyncHandler(async (req, res) => {
  const orgId = req.params.orgId || req.query.organizationId;
  const branches = await branchService.listBranches(orgId, req.admin);
  res.json({ success: true, data: branches });
});

const getBranch = asyncHandler(async (req, res) => {
  const branch = await branchService.getBranchById(req.params.branchId);
  res.json({ success: true, data: branch });
});

const createBranch = asyncHandler(async (req, res) => {
  const orgId = req.params.orgId || req.body.organizationId;
  const branch = await branchService.createBranch(req.body, orgId);
  res.status(201).json({ success: true, data: branch });
});

const updateBranch = asyncHandler(async (req, res) => {
  const branch = await branchService.updateBranch(req.params.branchId, req.body);
  res.json({ success: true, data: branch });
});

const duplicateSettings = asyncHandler(async (req, res) => {
  const { source_branch_id, copy_settings } = req.body;
  const result = await branchService.duplicateSettings(
    req.params.branchId,
    source_branch_id,
    copy_settings
  );
  res.json({ success: true, data: result });
});

// --- Delivery Zones ---
const listBranchZones = asyncHandler(async (req, res) => {
  const zones = await branchService.listBranchZones(req.params.branchId);
  res.json({ success: true, data: zones });
});

const createBranchZone = asyncHandler(async (req, res) => {
  const zone = await branchService.createBranchZone(req.params.branchId, req.body);
  res.status(201).json({ success: true, data: zone });
});

const updateBranchZone = asyncHandler(async (req, res) => {
  const zone = await branchService.updateBranchZone(req.params.zoneId, req.body);
  res.json({ success: true, data: zone });
});

const deleteBranchZone = asyncHandler(async (req, res) => {
  const result = await branchService.deleteBranchZone(req.params.zoneId);
  res.json({ success: true, data: result });
});

// --- Menu Overrides ---
const getBranchMenuOverrides = asyncHandler(async (req, res) => {
  const overrides = await branchService.getBranchMenuOverrides(req.params.branchId);
  res.json({ success: true, data: overrides });
});

const updateBranchMenuItem = asyncHandler(async (req, res) => {
  const override = await branchService.updateBranchMenuItem(
    req.params.branchId,
    req.params.menuItemId,
    req.body
  );
  res.json({ success: true, data: override });
});

// --- Smart Delivery Routing ---
const checkDeliveryAvailability = asyncHandler(async (req, res) => {
  const { latitude, longitude, items, strategy, organizationId } = req.query;
  const result = await smartRoutingService.routeDeliveryOrder({
    organizationId,
    customerLatitude: latitude,
    customerLongitude: longitude,
    items: items ? JSON.parse(items) : [],
    preferredStrategy: strategy,
  });
  res.json({ success: true, data: result });
});

const calculateRoute = asyncHandler(async (req, res) => {
  const { latitude, longitude, items, strategy, organizationId } = req.body;
  const result = await smartRoutingService.routeDeliveryOrder({
    organizationId,
    customerLatitude: latitude,
    customerLongitude: longitude,
    items: items || [],
    preferredStrategy: strategy,
  });
  res.json({ success: true, data: result });
});

// --- Order Reassignment ---
const reassignOrder = asyncHandler(async (req, res) => {
  const { newBranchId, reason } = req.body;
  const actorId = req.admin?.id || null;
  const result = await branchService.reassignOrderBranch(
    req.params.orderId,
    newBranchId,
    reason,
    actorId
  );
  res.json({ success: true, data: result });
});

// --- Stock Transfers ---
const listTransfers = asyncHandler(async (req, res) => {
  const transfers = await stockTransferService.listTransfers(req.query);
  res.json({ success: true, data: transfers });
});

const createTransfer = asyncHandler(async (req, res) => {
  const actorId = req.admin?.id || null;
  const transfer = await stockTransferService.createTransfer({
    ...req.body,
    createdBy: actorId,
  });
  res.status(201).json({ success: true, data: transfer });
});

const receiveTransfer = asyncHandler(async (req, res) => {
  const actorId = req.admin?.id || null;
  const transfer = await stockTransferService.receiveTransfer(req.params.id, actorId);
  res.json({ success: true, data: transfer });
});

const rejectTransfer = asyncHandler(async (req, res) => {
  const actorId = req.admin?.id || null;
  const transfer = await stockTransferService.rejectTransfer(
    req.params.id,
    req.body.notes,
    actorId
  );
  res.json({ success: true, data: transfer });
});

module.exports = {
  listBranches,
  getBranch,
  createBranch,
  updateBranch,
  duplicateSettings,
  listBranchZones,
  createBranchZone,
  updateBranchZone,
  deleteBranchZone,
  getBranchMenuOverrides,
  updateBranchMenuItem,
  checkDeliveryAvailability,
  calculateRoute,
  reassignOrder,
  listTransfers,
  createTransfer,
  receiveTransfer,
  rejectTransfer,
};
