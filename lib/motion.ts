import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@bakas_reduce_motion';
let reduceMotion = false;

export async function loadMotionSetting(): Promise<void> {
  try {
    const value = await AsyncStorage.getItem(STORAGE_KEY);
    reduceMotion = value === 'true';
  } catch {
    reduceMotion = false;
  }
}

export function areAnimationsEnabled(): boolean {
  return !reduceMotion;
}

export async function setMotionEnabled(value: boolean): Promise<void> {
  reduceMotion = !value;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, reduceMotion ? 'true' : 'false');
  } catch {
    // Keep the in-memory value even if storage is unavailable.
  }
}
