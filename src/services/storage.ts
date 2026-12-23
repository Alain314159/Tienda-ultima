import { Preferences } from '@capacitor/preferences';
import { esNativo } from './platform';

export const Storage = {
  async get(key: string) {
    if (esNativo()) {
      const { value } = await Preferences.get({ key });
      return value;
    }
    return localStorage.getItem(key);
  },

  async set(key: string, value: string) {
    if (esNativo()) {
      await Preferences.set({ key, value: String(value) });
    } else {
      localStorage.setItem(key, String(value));
    }
  },

  async remove(key: string) {
    if (esNativo()) {
      await Preferences.remove({ key });
    } else {
      localStorage.removeItem(key);
    }
  },

  async getJSON(key: string) {
    const raw = await this.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  /**
   * Como `getJSON` pero parseando con la frontera del llamante
   * (Preferences/localStorage es entrada no confiable tras una OTA o
   * una corrupción): si el parseo rechaza, devuelve null y el llamante
   * usa su defecto, nunca el objeto crudo casteado.
   */
  async getJSONValidado<T>(key: string, parsear: (v: unknown) => T | null): Promise<T | null> {
    const crudo = await this.getJSON(key);
    if (crudo === null) return null;
    try {
      return parsear(crudo);
    } catch {
      return null;
    }
  },

  async setJSON(key: string, value: unknown) {
    await this.set(key, JSON.stringify(value));
  },
};
