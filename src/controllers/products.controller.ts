import { Request, Response } from "express";
import { ProductModel } from "../models/product.model";
import { deleteCloudinaryImage } from '../services/cloudinary.service';

function toTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;

  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }

  return undefined;
}

function parseNumber(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Ignore invalid JSON
    }
  }

  return [];
}

function parseSizes(value: unknown): string[] {
  const flatten = (input: unknown): string[] => {
    if (Array.isArray(input)) {
      return input.flatMap((entry) => flatten(entry));
    }

    if (typeof input === 'string') {
      const trimmed = input.trim();
      if (!trimmed) return [];

      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            return parsed.flatMap((entry: unknown) => flatten(entry));
          }
        } catch {
          // Fall back to comma-separated values
        }
      }

      return trimmed
        .split(',')
        .map((size) => size.trim())
        .filter((size) => size.length > 0);
    }

    if (typeof input === 'number' && Number.isFinite(input)) {
      return [String(input)];
    }

    return [];
  };

  return Array.from(new Set(flatten(value)));
}

function parseImages(value: unknown): string[] {
  const images = parseArray(value);

  return Array.from(
    new Set(
      images
        .filter((image): image is string => typeof image === 'string')
        .map((image) => image.trim())
        .filter((image) => image.length > 0)
    )
  );
}

function parseColors(value: unknown): {
  name: string;
  code: string;
  images: string[];
}[] {
  const colors = parseArray(value);

  return colors
    .filter((color) => typeof color === 'object' && color !== null)
    .map((color: any) => ({
      name: toTrimmedString(color.name),
      code: toTrimmedString(color.code),
      images: parseImages(color.images),
    }))
    .filter((color) => color.name !== '' && color.code !== '');
}

function getUploadedImageUrl(req: Request): string {
  const imageUrl = (req as any).cloudinaryImageUrl;

  return typeof imageUrl === 'string' && imageUrl.trim() !== ''
    ? imageUrl
    : '';
}

// Get all products
export const getAllProducts = async (req: Request, res: Response) => {
  try {
    const includeInactive = req.query.includeInactive === 'true';
    const filter = includeInactive ? {} : { active: true };
    const products = await ProductModel.find(filter).sort({ createdAt: -1 });
    res.json(products);
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
};

// Get product by ID
export const getProductById = async (req: Request, res: Response) => {
  try {
    const product = await ProductModel.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    res.json(product);
  } catch {
    res.status(500).json({ message: 'Error fetching product' });
  }
};

// Create product
export const createProduct = async (req: Request, res: Response) => {
  try {
    const title = toTrimmedString(req.body?.title);
    const description = toTrimmedString(req.body?.description);

    const imageUrl =
      getUploadedImageUrl(req) ||
      toTrimmedString(req.body?.imageUrl);

    const images = parseImages(req.body?.images);
    const colors = parseColors(req.body?.colors);

    const price = parseNumber(req.body?.price);

    const stockInput = req.body?.stock;

    const stock =
      stockInput === undefined ||
      stockInput === null ||
      (typeof stockInput === 'string' && stockInput.trim() === '')
        ? 0
        : parseNumber(stockInput);

    const sizes = parseSizes(req.body?.sizes);
    const active = parseBoolean(req.body?.active);

    if (!title) {
      return res.status(400).json({ message: 'title is required' });
    }

    if (price === undefined || price < 0) {
      return res.status(400).json({
        message: 'price must be a number >= 0',
      });
    }

    if (stock === undefined || stock < 0) {
      return res.status(400).json({
        message: 'stock must be a number >= 0',
      });
    }

    const product = await ProductModel.create({
      title,
      description,
      imageUrl,
      images,
      colors,
      price,
      stock,
      sizes,
      active: active ?? true,
    });

    res.status(201).json({
      message: 'Product created',
      product,
    });
  } catch (error) {
    console.error('Create product error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Update product
export const updateProduct = async (req: Request, res: Response) => {
  const uploadedImageUrl = getUploadedImageUrl(req);
  let uploadedImageKept = false;

  try {
    const body = req.body ?? {};

    const oldProduct = await ProductModel.findById(req.params.id);

    if (!oldProduct) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const updates: Record<string, any> = {};

    if (typeof body.title === 'string') {
      const title = body.title.trim();

      if (!title) {
        return res.status(400).json({ message: 'title is required' });
      }

      updates.title = title;
    }

    if (typeof body.description === 'string') {
      updates.description = body.description.trim();
    }

    if (uploadedImageUrl) {
      updates.imageUrl = uploadedImageUrl;
    } else if (typeof body.imageUrl === 'string') {
      updates.imageUrl = body.imageUrl.trim();
    }

    if (body.images !== undefined) {
      updates.images = parseImages(body.images);
    }

    if (body.colors !== undefined) {
      updates.colors = parseColors(body.colors);
    }

    const active = parseBoolean(body.active);

    if (active !== undefined) {
      updates.active = active;
    }

    if (body.price !== undefined) {
      const price = parseNumber(body.price);

      if (price === undefined || price < 0) {
        return res.status(400).json({
          message: 'price must be a number >= 0',
        });
      }

      updates.price = price;
    }

    if (body.stock !== undefined) {
      const stock = parseNumber(body.stock);

      if (stock === undefined || stock < 0) {
        return res.status(400).json({
          message: 'stock must be a number >= 0',
        });
      }

      updates.stock = stock;
    }

    if (body.sizes !== undefined) {
      updates.sizes = parseSizes(body.sizes);
    }

    const product = await ProductModel.findByIdAndUpdate(
      req.params.id,
      updates,
      { new: true, runValidators: true }
    );

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    // أصبح الرابط الجديد محفوظاً في MongoDB
    uploadedImageKept = true;

    // الصور القديمة التي لم تعد موجودة في المنتج بعد التحديث
    const oldImageUrls = collectProductImageUrls(oldProduct);
    const currentImageUrls = new Set(
      collectProductImageUrls(product)
    );

    const removedImageUrls = oldImageUrls.filter(
      (url) => !currentImageUrls.has(url)
    );

    // لا نحذف الصور إلا بعد نجاح تحديث MongoDB
    const productId = String(req.params.id);

await deleteUnusedProductImages(
  removedImageUrls,
  productId
);
    return res.json(product);
  } catch (error) {
    console.error('Update product error:', error);
    return res.status(500).json({ message: 'Server error' });
  } finally {
    // إذا فشل التحديث، نحذف الصورة الجديدة التي رُفعت
    if (uploadedImageUrl && !uploadedImageKept) {
      try {
        await deleteCloudinaryImage(uploadedImageUrl);
      } catch (error) {
        console.error(
          'Failed to clean up newly uploaded image:',
          error
        );
      }
    }
  }
};

// Delete product
export const deleteProduct = async (req: Request, res: Response) => {
  try {
    // نحصل على الصور قبل حذف المنتج
    const product = await ProductModel.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const imageUrls = collectProductImageUrls(product);

    // نحذف المنتج من MongoDB أولاً
    await ProductModel.findByIdAndDelete(req.params.id);

    // ثم نحذف الصور التي لم تعد مستخدمة
    await deleteUnusedProductImages(imageUrls);

    return res.json({
      message: 'Product deleted successfully',
    });
  } catch (error) {
    console.error('Delete product error:', error);

    return res.status(500).json({
      message: 'Error deleting product',
    });
  }
};

function collectProductImageUrls(product: any): string[] {
  const urls: string[] = [];

  if (typeof product?.imageUrl === 'string') {
    urls.push(product.imageUrl);
  }

  if (Array.isArray(product?.images)) {
    urls.push(...product.images);
  }

  if (Array.isArray(product?.colors)) {
    for (const color of product.colors) {
      if (Array.isArray(color?.images)) {
        urls.push(...color.images);
      }
    }
  }

  return Array.from(
    new Set(
      urls.filter(
        (url) => typeof url === 'string' && url.trim() !== ''
      )
    )
  );
}

// حذف الصور التي لم تعد مستخدمة في أي منتج
async function deleteUnusedProductImages(
  urls: string[],
  excludeProductId?: string
): Promise<void> {
  const uniqueUrls = Array.from(new Set(urls));

  if (uniqueUrls.length === 0) return;

  const filter: any = {
    $or: [
      { imageUrl: { $in: uniqueUrls } },
      { images: { $in: uniqueUrls } },
      { 'colors.images': { $in: uniqueUrls } },
    ],
  };

  if (excludeProductId) {
    filter._id = { $ne: excludeProductId };
  }

  const productsUsingImages = await ProductModel.exists(filter);

  if (productsUsingImages) {
    return;
  }

  for (const url of uniqueUrls) {
    try {
      await deleteCloudinaryImage(url);
    } catch (error) {
      console.error('Cloudinary image deletion error:', error);
    }
  }
}