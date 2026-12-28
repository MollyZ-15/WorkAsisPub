/** Native Electron bridge deliberately contains only display and local picker operations. */
export const DISPLAY_SCALES = [100, 115, 125, 150] as const;
export type DisplayScale = typeof DISPLAY_SCALES[number];
export const DEFAULT_DISPLAY_SCALE: DisplayScale = 115;
export interface NativeDesktopSettings {
  getZoom(): Promise<number>;
  setZoom(value: DisplayScale): Promise<number>;
  subscribeZoom(callback: (value: number) => void): () => void;
  pickDirectory(current?: string): Promise<{ canceled: boolean; path?: string }>;
  openDataFolder(): Promise<{ ok: boolean }>;
}
declare global {
  interface Window { workasisDesktopSettings?: NativeDesktopSettings; }
}
export function desktopSettings() {
  return typeof window === "undefined" ? undefined : window.workasisDesktopSettings;
}
export function isDisplayScale(value: number): value is DisplayScale {
  return (DISPLAY_SCALES as readonly number[]).includes(value);
}
