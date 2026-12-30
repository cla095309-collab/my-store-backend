
import Router from 'express';
import {
  createOrder,
  createOrderPdf,
  deleteOrder,
  getAllOrders,
  getOrderById,
  updateOrder,
  getOnlineOrdersStatsController
} from '../controllers/order.controller';
const router = Router();

router.get('/', getAllOrders);
router.get('/stats', getOnlineOrdersStatsController);
router.get('/:id', getOrderById);
router.post('/', createOrder);
router.put('/:id', updateOrder);
router.delete('/:id', deleteOrder);

router.get('/:id/pdf', createOrderPdf);

export default router;
