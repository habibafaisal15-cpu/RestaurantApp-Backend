const express = require('express');
const branchController = require('../../../controllers/delivery/branchController');
const { authenticateAdmin } = require('../../../middleware/authMiddleware');

const router = express.Router();

router.use(authenticateAdmin);

router.get('/', branchController.listTransfers);
router.post('/', branchController.createTransfer);
router.post('/:id/receive', branchController.receiveTransfer);
router.post('/:id/reject', branchController.rejectTransfer);

module.exports = router;
