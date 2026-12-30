
import crypto from 'node:crypto';
import { AdminSettingsModel } from '../models/admin-settings.model';
import {
  sendAdminEmailVerification,
  sendAdminPasswordReset,
} from './email.service';

const TOKEN_TTL_MS = 15 * 60 * 1000;

// ==================== PASSWORD HASH ====================

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');

  const hash = crypto
    .scryptSync(password, salt, 64)
    .toString('hex');

  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(
  password: string,
  storedHash: string
): boolean {
  const [algorithm, salt, hash] = storedHash.split('$');

  if (algorithm !== 'scrypt' || !salt || !hash) {
    return false;
  }

  const suppliedHash = crypto.scryptSync(password, salt, 64);
  const storedBuffer = Buffer.from(hash, 'hex');

  if (storedBuffer.length !== suppliedHash.length) {
    return false;
  }

  return crypto.timingSafeEqual(suppliedHash, storedBuffer);
}

// ==================== TOKEN HELPERS ====================

function generateToken() {
  const token = crypto.randomBytes(32).toString('hex');

  const tokenHash = crypto
    .createHash('sha256')
    .update(token)
    .digest('hex');

  return { token, tokenHash };
}

function hashToken(token: string): string {
  return crypto
    .createHash('sha256')
    .update(token)
    .digest('hex');
}

// ==================== INITIALIZATION ====================

export async function initializeAdminSettings() {
  const existing = await AdminSettingsModel.findOne();

  if (existing) return existing;

  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error('Admin credentials are missing');
  }

  return AdminSettingsModel.create({
    email: email.trim().toLowerCase(),
    passwordHash: hashPassword(password),
  });
}

// ==================== GET SETTINGS ====================

export async function getAdminSettings() {
  return AdminSettingsModel.findOne();
}

// ==================== REQUEST EMAIL CHANGE ====================

export async function requestAdminEmailChange(
  email: string,
  currentPassword: string
) {
  const settings = await AdminSettingsModel.findOne();

  if (!settings) {
    throw new Error('Admin settings not initialized');
  }

  if (!verifyPassword(currentPassword, settings.passwordHash)) {
    throw new Error('Current password is incorrect');
  }

  const normalizedEmail = email.trim().toLowerCase();

  if (normalizedEmail === settings.email) {
    throw new Error('This is already your current email');
  }

  const existingEmail = await AdminSettingsModel.findOne({
    email: normalizedEmail,
    _id: { $ne: settings._id },
  });

  if (existingEmail) {
    throw new Error('Email is already in use');
  }

  const { token, tokenHash } = generateToken();

  settings.pendingEmail = normalizedEmail;
  settings.emailVerificationTokenHash = tokenHash;
  settings.emailVerificationExpires = new Date(
    Date.now() + TOKEN_TTL_MS
  );

  await settings.save();

  try {
    await sendAdminEmailVerification(normalizedEmail, token);
  } catch (error) {
    settings.pendingEmail = null;
    settings.emailVerificationTokenHash = null;
    settings.emailVerificationExpires = null;

    await settings.save();

    throw error;
  }

  return {
    message: 'Confirmation email sent. Please check your new email address.',
  };
}

// Backward compatibility with the previous controller function name.
export async function updateAdminEmail(
  email: string,
  currentPassword: string
) {
  return requestAdminEmailChange(email, currentPassword);
}

// ==================== VERIFY EMAIL CHANGE ====================

export async function verifyAdminEmail(token: string) {
  if (!token) {
    throw new Error('Verification token is required');
  }

  const settings = await AdminSettingsModel.findOne({
    emailVerificationTokenHash: hashToken(token),
    emailVerificationExpires: { $gt: new Date() },
  });

  if (!settings || !settings.pendingEmail) {
    throw new Error('Invalid or expired verification link');
  }

  const existingEmail = await AdminSettingsModel.findOne({
    email: settings.pendingEmail,
    _id: { $ne: settings._id },
  });

  if (existingEmail) {
    throw new Error('Email is already in use');
  }

  settings.email = settings.pendingEmail;
  settings.pendingEmail = null;
  settings.emailVerificationTokenHash = null;
  settings.emailVerificationExpires = null;

  await settings.save();

  return {
    message: 'Admin email successfully verified and updated',
    email: settings.email,
  };
}

// ==================== UPDATE PASSWORD WHILE LOGGED IN ====================

export async function updateAdminPassword(
  currentPassword: string,
  newPassword: string
) {
  const settings = await AdminSettingsModel.findOne();

  if (!settings) {
    throw new Error('Admin settings not initialized');
  }

  if (!verifyPassword(currentPassword, settings.passwordHash)) {
    throw new Error('Current password is incorrect');
  }

  if (newPassword.length < 12) {
    throw new Error('Password must be at least 12 characters long');
  }

  settings.passwordHash = hashPassword(newPassword);

  // Invalidate any outstanding password-reset link.
  settings.passwordResetTokenHash = null;
  settings.passwordResetExpires = null;

  await settings.save();

  return {
    message: 'Password successfully updated',
  };
}

// ==================== FORGOT PASSWORD ====================

export async function requestAdminPasswordReset(email: string) {
  const normalizedEmail = email.trim().toLowerCase();

  const settings = await AdminSettingsModel.findOne({
    email: normalizedEmail,
  });

  // Do not reveal whether the submitted email exists.
  if (!settings) {
    return {
      found: false,
      message: 'No administrator account was found with this email.',
    };
  }

  const { token, tokenHash } = generateToken();

  settings.passwordResetTokenHash = tokenHash;
  settings.passwordResetExpires = new Date(
    Date.now() + TOKEN_TTL_MS
  );

  await settings.save();

  try {
    await sendAdminPasswordReset(settings.email, token);
  } catch (error) {
    settings.passwordResetTokenHash = null;
    settings.passwordResetExpires = null;

    await settings.save();

    throw error;
  }

  return {
    found: true,
    message: 'If this email belongs to an admin account, a reset link will be sent.',
  };
}

// ==================== RESET PASSWORD USING TOKEN ====================

export async function resetAdminPassword(
  token: string,
  newPassword: string
) {
  if (!token) {
    throw new Error('Reset token is required');
  }

  if (newPassword.length < 12) {
    throw new Error('Password must be at least 12 characters long');
  }

  const settings = await AdminSettingsModel.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpires: { $gt: new Date() },
  });

  if (!settings) {
    throw new Error('Invalid or expired password reset link');
  }

  settings.passwordHash = hashPassword(newPassword);
  settings.passwordResetTokenHash = null;
  settings.passwordResetExpires = null;

  await settings.save();

  return {
    message: 'Password successfully reset',
  };
}
