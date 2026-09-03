const express = require('express');
const adminController = require('../../../controllers/admin/adminController');
const branchController = require('../../../controllers/delivery/branchController');
const { authenticateAdmin } = require('../../../middleware/authMiddleware');
const {
  validateBody,
  walkInOrderSchema,
  requestBillSchema,
} = require('../../../validators/adminSchemas');

const router = express.Router();

router.use(authenticateAdmin);

router.post('/walk-in', validateBody(walkInOrderSchema), adminController.createWalkInOrder);
router.post(
  '/:id/request-bill',
  validateBody(requestBillSchema),
  adminController.requestBill,
);

// Multi-Branch Smart Routing & Manual Reassignment (Spec Section 19, 20 & 23)
router.post('/route', branchController.calculateRoute);
router.post('/:orderId/reassign', branchController.reassignOrder);

module.exports = router;

