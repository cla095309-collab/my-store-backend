import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({

  customerName: {
    type: String,
    required: true
  },

  phone: {
    type: String,
    required: true
  },

  address: {
    type: String,
    required: true
  },
  wilaya: {
  type: String,
  required: true
},

municipality: {
  type: String,
  required: true
},

shippingType: {
  type: String,
  enum: ['home', 'desk'],
  required: true
},

shippingPrice: {
  type: Number,
  required: true,
  min: 0
},

  product: {
    type: String,
    required: true
  },

  size: String,

  color: String,

  quantity: Number,

  price: {
  type: Number,
  required: true
},
totalPrice: {
    type: Number,
    required: true
  },

  notes: String,

  source: {
  type: String,
  enum: ['Facebook', 'TikTok', 'Instagram', 'Google', 'YouTube', 'Direct', 'Other'],
  default: 'Direct',
},

  status: {
    type: String,
    enum: ['pending', 'confirmed', 'delivered', 'cancelled', 'completed'],
    default: 'pending'
  },

  orderDate: {
    type: Date,
    default: Date.now
  }
},
{
  timestamps: true
});

export const OrderModel = mongoose.model('Order', orderSchema);