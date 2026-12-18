/**
 * Компонент mob_secure_store: локальное защищённое хранилище токенов и кэш каталога.
 * Разделение интерфейсов (принцип ISP): SecureTokenStorage и AppCacheStorage.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

export interface SecureTokenStorage {
  setSecure(key: string, value: string): Promise<void>;
  getSecure(key: string): Promise<string | null>;
  removeSecure(key: string): Promise<void>;
}

export interface AppCacheStorage {
  cacheSet<T>(key: string, value: T): Promise<void>;
  cacheGet<T>(key: string): Promise<T | null>;
}

const SECURE_PREFIX = "fitagg_sec_";
const CACHE_PREFIX = "fitagg_cache_";

async function writeRaw(fullKey: string, value: string): Promise<void> {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(fullKey, value);
    return;
  }
  await AsyncStorage.setItem(fullKey, value);
}

async function readRaw(fullKey: string): Promise<string | null> {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    return window.localStorage.getItem(fullKey);
  }
  return AsyncStorage.getItem(fullKey);
}

async function deleteRaw(fullKey: string): Promise<void> {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    window.localStorage.removeItem(fullKey);
    return;
  }
  await AsyncStorage.removeItem(fullKey);
}

export const mobSecureStore: SecureTokenStorage & AppCacheStorage = {
  async setSecure(key: string, value: string): Promise<void> {
    await writeRaw(`${SECURE_PREFIX}${key}`, value);
  },

  async getSecure(key: string): Promise<string | null> {
    return readRaw(`${SECURE_PREFIX}${key}`);
  },

  async removeSecure(key: string): Promise<void> {
    await deleteRaw(`${SECURE_PREFIX}${key}`);
  },

  async cacheSet<T>(key: string, value: T): Promise<void> {
    await writeRaw(`${CACHE_PREFIX}${key}`, JSON.stringify(value));
  },

  async cacheGet<T>(key: string): Promise<T | null> {
    const raw = await readRaw(`${CACHE_PREFIX}${key}`);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  },
};
