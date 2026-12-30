
import mongoose, { Schema } from 'mongoose';

const storeSettingsSchema = new Schema(
  {
    storeName: {
      type: String,
      default: 'My Store',
    },

    phone: {
      type: String,
      default: '',
    },

    address: {
      type: String,
      default: '',
    },

    currency: {
      type: String,
      default: 'DZD',
    },

    language: {
      type: String,
      default: 'ar',
    },

    logoUrl: {
      type: String,
      default: '',
    },
    
shippingPrices: {
  type: Map,
  of: new Schema(
    {
      home: { type: Number, default: 0 },
      desk: { type: Number, default: 0 },
    },
    { _id: false }
  ),
  default: {},
},

  },
  
  {
    timestamps: true,
  }
);

export const StoreSettingsModel = mongoose.model(
  'StoreSettings',
  storeSettingsSchema
);
