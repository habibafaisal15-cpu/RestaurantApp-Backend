const express = require('express');
const branchController = require('../../../controllers/delivery/branchController');
const { authenticateAdmin } = require('../../../middleware/authMiddleware');

const router = express.Router();

router.use(authenticateAdmin);

// Organization branches: GET & POST
router.get('/', branchController.listBranches);
router.post('/', branchController.createBranch);

// Single branch: GET, PATCH
router.get('/:branchId', branchController.getBranch);
router.patch('/:branchId', branchController.updateBranch);

// Branch configuration replication
router.post('/:branchId/duplicate-settings', branchController.duplicateSettings);

// Branch delivery zones
router.get('/:branchId/delivery-zones', branchController.listBranchZones);
router.post('/:branchId/delivery-zones', branchController.createBranchZone);
router.patch('/:branchId/delivery-zones/:zoneId', branchController.updateBranchZone);
router.delete('/:branchId/delivery-zones/:zoneId', branchController.deleteBranchZone);

// Branch menu overrides
router.get('/:branchId/menu-overrides', branchController.getBranchMenuOverrides);
router.patch('/:branchId/menu-overrides/:menuItemId', branchController.updateBranchMenuItem);

module.exports = router;
