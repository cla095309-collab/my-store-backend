
import { StoreSettingsModel } from '../models/store-settings.model';

export async function getStoreSettings() {
  let settings = await StoreSettingsModel.findOne();

  if (!settings) {
    settings = await StoreSettingsModel.create({});
  }

  return settings;
}

export async function updateStoreSettings(data: Record<string, unknown>) {
  let settings = await StoreSettingsModel.findOne();

  if (!settings) {
    settings = await StoreSettingsModel.create(data);
  } else {
    Object.assign(settings, data);
    await settings.save();
  }

  return settings;
}
