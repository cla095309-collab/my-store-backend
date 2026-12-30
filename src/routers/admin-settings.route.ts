import { Router, type RequestHandler } from 'express';

import {
  getAdminSettingsController,
  updateAdminEmailController,
  updateAdminPasswordController,
  verifyAdminEmailController,
  forgotAdminPasswordController,
  resetAdminPasswordController,
} from '../controllers/admin-settings.controller';

const router = Router();

export function createAdminSettingsRouter(requireAdmin: RequestHandler) {
  // إعدادات الحساب
  router.get('/', requireAdmin, getAdminSettingsController);

  // تغيير البريد وإرسال رابط التأكيد
  router.put('/email', requireAdmin, updateAdminEmailController);

  // تأكيد البريد عبر الرابط
  router.get('/verify-email', verifyAdminEmailController);

  // تغيير كلمة المرور للمستخدم المسجل
  router.put('/password', requireAdmin, updateAdminPasswordController);

  // نسيت كلمة المرور - بدون تسجيل دخول
  router.post('/forgot-password', forgotAdminPasswordController);

  // إعادة تعيين كلمة المرور عبر الرابط
  router.post('/reset-password', resetAdminPasswordController);

  return router;
}

export default createAdminSettingsRouter;