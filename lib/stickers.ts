import AsyncStorage from '@react-native-async-storage/async-storage';
import { db } from './firebase';
import { doc, getDoc, setDoc, onSnapshot, type Unsubscribe } from 'firebase/firestore';

const KEY = '@collected_stickers';

/** Load the locally unlocked anchor stickers (device cache). */
export async function loadStickers(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** Unlock one character's anchor sticker locally (idempotent). */
export async function unlockSticker(character: string): Promise<void> {
  try {
    const current = await loadStickers();
    if (current.includes(character)) return;
    await AsyncStorage.setItem(KEY, JSON.stringify([...current, character]));
  } catch {
    // Ignore storage failures — the session still saves to Firestore.
  }
}

// ---------------------------------------------------------------------------
// Per-student (cloud) stickers — used by the teacher side for real-time sync.
// ---------------------------------------------------------------------------

const studentDocRef = (teacherUid: string, studentId: string) =>
  doc(db, 'users', teacherUid, 'students', studentId);

/** Load a student's unlocked stickers from Firestore (falls back to local). */
export async function loadStudentStickers(teacherUid: string, studentId: string): Promise<string[]> {
  try {
    const snap = await getDoc(studentDocRef(teacherUid, studentId));
    if (snap.exists()) {
      const data = snap.data();
      if (Array.isArray(data.stickers)) {
        return data.stickers.filter((x: any) => typeof x === 'string');
      }
    }
  } catch {
    // Fall through to local cache.
  }
  return loadStickers();
}

/** Unlock one character's sticker for a student in Firestore (idempotent) + local cache. */
export async function unlockStudentSticker(
  teacherUid: string,
  studentId: string,
  character: string
): Promise<void> {
  // Always update local cache (offline-first).
  await unlockSticker(character);
  try {
    const ref = studentDocRef(teacherUid, studentId);
    const snap = await getDoc(ref);
    const current: string[] = snap.exists() && Array.isArray(snap.data().stickers)
      ? snap.data().stickers.filter((x: any) => typeof x === 'string')
      : [];
    if (current.includes(character)) return;
    await setDoc(ref, { stickers: [...current, character] }, { merge: true });
  } catch (e) {
    console.warn('unlockStudentSticker failed:', e);
  }
}

/** Subscribe to a student's stickers in real time. Returns an unsubscribe function. */
export function subscribeStudentStickers(
  teacherUid: string,
  studentId: string,
  callback: (stickers: string[]) => void
): Unsubscribe {
  return onSnapshot(studentDocRef(teacherUid, studentId), (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      if (Array.isArray(data.stickers)) {
        callback(data.stickers.filter((x: any) => typeof x === 'string'));
        return;
      }
    }
    callback([]);
  }, () => {
    loadStickers().then(callback);
  });
}