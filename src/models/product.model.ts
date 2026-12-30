import mongoose from 'mongoose';

const colorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    images: { type: [String], default: [] },
  },
  { _id: false }
);

const productSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    sizes: { type: [String], default: [] },
    description: { type: String, default: '', trim: true },

    // الصورة القديمة، للحفاظ على توافق المنتجات السابقة
    imageUrl: { type: String, default: '' },

    // صور المنتج العامة
    images: { type: [String], default: [] },

    // الألوان، ولكل لون صوره الخاصة
    colors: { type: [colorSchema], default: [] },

    stock: { type: Number, default: 0, min: 0 },
    active: { type: Boolean, default: true },
  },
  {
    timestamps: true,
  }
);

productSchema.index({ title: 1 });

export const ProductModel = mongoose.model('Product', productSchema);