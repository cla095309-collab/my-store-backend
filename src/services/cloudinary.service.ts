import { v2 as cloudinary } from 'cloudinary';

const CLOUDINARY_FOLDER = 'my-store/products';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// استخراج public_id من رابط Cloudinary
function getCloudinaryPublicId(imageUrl: string): string | null {
  try {
    const url = new URL(imageUrl);

    if (url.hostname !== 'res.cloudinary.com') {
      return null;
    }

    const parts = url.pathname.split('/').filter(Boolean);
    const uploadIndex = parts.indexOf('upload');

    if (uploadIndex === -1) return null;

    const versionIndex = parts.findIndex(
      (part, index) =>
        index > uploadIndex && /^v\d+$/.test(part)
    );

    if (versionIndex === -1) return null;

    const publicIdParts = parts.slice(versionIndex + 1);

    if (publicIdParts.length === 0) return null;

    const lastIndex = publicIdParts.length - 1;

    publicIdParts[lastIndex] = publicIdParts[lastIndex].replace(
      /\.[^/.]+$/,
      ''
    );

    const publicId = decodeURIComponent(publicIdParts.join('/'));

    // لا نحذف إلا الصور الموجودة في مجلد منتجات المتجر
    if (!publicId.startsWith(`${CLOUDINARY_FOLDER}/`)) {
      return null;
    }

    return publicId;
  } catch {
    return null;
  }
}

export async function deleteCloudinaryImage(
  imageUrl: string
): Promise<void> {
  const publicId = getCloudinaryPublicId(imageUrl);

  if (!publicId) {
    return;
  }

  const result = await cloudinary.uploader.destroy(publicId, {
    resource_type: 'image',
  });

  if (result.result !== 'ok' && result.result !== 'not found') {
    throw new Error(
      `Cloudinary deletion failed for ${publicId}: ${result.result}`
    );
  }
}