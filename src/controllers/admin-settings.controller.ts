
import { Request, Response } from 'express';

import {
  getAdminSettings,
  requestAdminEmailChange,
  updateAdminPassword,
  verifyAdminEmail,
  requestAdminPasswordReset,
  resetAdminPassword,
} from '../services/admin-settings.service';

// ==================== GET ADMIN SETTINGS ====================

export async function getAdminSettingsController(
  req: Request,
  res: Response
) {
  try {
    const settings = await getAdminSettings();

    return res.json({
      success: true,
      data: settings
        ? { email: settings.email, pendingEmail: settings.pendingEmail ?? null }
        : { email: process.env.ADMIN_EMAIL ?? '', pendingEmail: null },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to load admin settings',
    });
  }
}

// ==================== REQUEST EMAIL CHANGE ====================

export async function updateAdminEmailController(
  req: Request,
  res: Response
) {
  try {
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';

    const currentPassword =
      typeof req.body?.currentPassword === 'string'
        ? req.body.currentPassword
        : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Valid email is required',
      });
    }

    if (!currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password is required',
      });
    }

    const result = await requestAdminEmailChange(
      email,
      currentPassword
    );

    return res.json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Failed to request email change';

    return res.status(400).json({
      success: false,
      message,
    });
  }
}

// ==================== VERIFY EMAIL ====================

export async function verifyAdminEmailController(
  req: Request,
  res: Response
) {
  try {
    const token =
      typeof req.query.token === 'string'
        ? req.query.token
        : '';

    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'Verification token is required',
      });
    }

    const result = await verifyAdminEmail(token);

    return res.json({
      success: true,
      message: result.message,
      data: {
        email: result.email,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Email verification failed';

    return res.status(400).json({
      success: false,
      message,
    });
  }
}

// ==================== UPDATE PASSWORD WHILE LOGGED IN ====================

export async function updateAdminPasswordController(
  req: Request,
  res: Response
) {
  try {
    const currentPassword = req.body?.currentPassword;
    const newPassword = req.body?.newPassword;

    if (
      typeof currentPassword !== 'string' ||
      typeof newPassword !== 'string' ||
      !currentPassword ||
      newPassword.length < 12
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Current password is required and new password must be at least 12 characters',
      });
    }

    const result = await updateAdminPassword(
      currentPassword,
      newPassword
    );

    return res.json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Failed to update password';

    return res.status(400).json({
      success: false,
      message,
    });
  }
}

// ==================== FORGOT PASSWORD ====================

export async function forgotAdminPasswordController(
  req: Request,
  res: Response
) {
  try {
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Valid email is required',
      });
    }

    const result = await requestAdminPasswordReset(email);

    if (!result.found) {
      return res.status(404).json({
        success: false,
        message: result.message,
      });
    }

    return res.json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    console.error('Forgot password error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to process password reset request',
    });
  }
}

// ==================== RESET PASSWORD ====================

export async function resetAdminPasswordController(
  req: Request,
  res: Response
) {
  try {
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token
        : '';

    const newPassword =
      typeof req.body?.newPassword === 'string'
        ? req.body.newPassword
        : '';

    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'Reset token is required',
      });
    }

    if (newPassword.length < 12) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 12 characters long',
      });
    }

    const result = await resetAdminPassword(
      token,
      newPassword
    );

    return res.json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Password reset failed';

    return res.status(400).json({
      success: false,
      message,
    });
  }
}
