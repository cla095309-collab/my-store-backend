
import { Request, Response } from 'express';
import {
  getStoreSettings,
  updateStoreSettings,
} from '../services/store-settings.service';

export const getStoreSettingsController = async (
  req: Request,
  res: Response
) => {
  try {
    const settings = await getStoreSettings();

    return res.json({
      success: true,
      data: settings,
    });
  } catch (error) {
    console.error('Get store settings error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to get store settings',
    });
  }
};

export const updateStoreSettingsController = async (
  req: Request,
  res: Response
) => {
  try {
    const allowedFields = [
      'storeName',
      'phone',
      'address',
      'currency',
      'language',
      'logoUrl',
      'shippingPrices',
    ];

    const data: Record<string, unknown> = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        data[field] = req.body[field];
      }
    }

    const settings = await updateStoreSettings(data);

    return res.json({
      success: true,
      message: 'Store settings updated successfully',
      data: settings,
    });
  } catch (error) {
    console.error('Update store settings error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to update store settings',
    });
  }
};
