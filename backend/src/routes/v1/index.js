const express = require('express');
const storefrontRoutes = require('./storefront');
const deliveryRoutes = require('./delivery');
const trackRoutes = require('./track');
const authRoutes = require('./auth');
const settingsRoutes = require('./settings');
const heroRoutes = require('./hero');
const slipsRoutes = require('./slips');
const salesRoutes = require('./sales');
const ordersRoutes = require('./orders');
const adminDealsRoutes = require('./admin/deals');
const adminStaffRoutes = require('./admin/staff');
const adminInventoryRoutes = require('./admin/inventory');
const adminBranchesRoutes = require('./admin/branches');
const adminTransfersRoutes = require('./admin/transfers');
const branchController = require('../../controllers/delivery/branchController');
const kitchenRoutes = require('./kitchen');
const cronRoutes = require('./cron');

const router = express.Router();

router.use('/auth', authRoutes);
router.use('/storefront', storefrontRoutes);
router.get('/delivery/availability', branchController.checkDeliveryAvailability);
router.use('/delivery', deliveryRoutes);
router.use('/track', trackRoutes);
router.use('/settings', settingsRoutes);
router.use('/hero', heroRoutes);
router.use('/slips', slipsRoutes);
router.use('/sales', salesRoutes);
router.use('/orders', ordersRoutes);
router.use('/admin/deals', adminDealsRoutes);
router.use('/admin/staff', adminStaffRoutes);
router.use('/admin/inventory', adminInventoryRoutes);
router.use('/admin/branches', adminBranchesRoutes);
router.use('/admin/transfers', adminTransfersRoutes);
router.use('/branches', adminBranchesRoutes);
router.use('/organizations/:orgId/branches', adminBranchesRoutes);
router.use('/inventory/transfers', adminTransfersRoutes);
router.use('/kitchen', kitchenRoutes);
router.use('/cron', cronRoutes);
router.get('/health', (_req, res) => {
  res.json({ success: true, message: 'API is running' });
});

router.get('/health/db', async (_req, res) => {
  const db = require('../../config/database');
  const started = Date.now();
  try {
    await db.raw('select 1 as ok');
    res.json({ success: true, db: 'ok', ms: Date.now() - started });
  } catch (err) {
    res.status(503).json({
      success: false,
      db: 'error',
      ms: Date.now() - started,
      message: err.message.split('\n')[0],
    });
  }
});

module.exports = router;
