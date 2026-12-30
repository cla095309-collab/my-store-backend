import mongoose, { Schema } from 'mongoose';

const adminSettingsSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },

    passwordHash: {
      type: String,
      required: true,
    },

    // البريد الجديد الذي ينتظر التأكيد
    pendingEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: null,
    },

    // Hash رمز تأكيد البريد
    emailVerificationTokenHash: {
      type: String,
      default: null,
    },

    emailVerificationExpires: {
      type: Date,
      default: null,
    },

    // Hash رمز استعادة كلمة المرور
    passwordResetTokenHash: {
      type: String,
      default: null,
    },

    passwordResetExpires: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

export const AdminSettingsModel = mongoose.model(
  'AdminSettings',
  adminSettingsSchema
);