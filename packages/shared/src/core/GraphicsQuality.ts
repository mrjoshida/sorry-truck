export type GraphicsQuality = 'classic' | 'ultra';

export const GRAPHICS_QUALITY_STORAGE_KEY = 'sorry_truck_graphics';

export function isValidGraphicsQuality(value: unknown): value is GraphicsQuality {
  return value === 'classic' || value === 'ultra';
}

export function loadSavedGraphicsQuality(): GraphicsQuality {
  try {
    const raw = localStorage.getItem(GRAPHICS_QUALITY_STORAGE_KEY);
    return isValidGraphicsQuality(raw) ? raw : 'classic';
  } catch {
    return 'classic';
  }
}

export function saveGraphicsQuality(quality: GraphicsQuality): void {
  try {
    localStorage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, quality);
  } catch {
    // Ignore storage errors in private browsing / headless contexts
  }
}
