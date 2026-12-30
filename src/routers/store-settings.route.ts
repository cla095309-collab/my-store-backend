
import { Router, type RequestHandler } from 'express';

import {
  getStoreSettingsController,
  updateStoreSettingsController,
} from '../controllers/store-settings.controller';

const router = Router();

export function createStoreSettingsRouter(requireAdmin: RequestHandler) {
  // Shipping prices are required by the public order form.
  router.get('/', getStoreSettingsController);

  router.put('/', requireAdmin, updateStoreSettingsController);

  return router;
}

export default createStoreSettingsRouter;
