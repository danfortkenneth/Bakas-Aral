import { Stack, useRouter, useSegments } from 'expo-router';
import { createContext, useState, useContext, useEffect, useRef } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadHapticsSetting } from '../lib/haptics';
import { loadMotionSetting } from '../lib/motion';
import { COLORS } from '../lib/theme';
import { auth, db } from '../lib/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';

const LanguageContext = createContext({
  lang: 'en' as 'en' | 'ph',
  setLang: (_l: 'en' | 'ph') => {},
});

type ActiveStudent = { id: string | null; name: string; avatar: string | null };

const UserContext = createContext<{
  firebaseUser: User | null;
  userData: any;
  activeStudent: ActiveStudent;
  loading: boolean;
}>({
  firebaseUser: null,
  userData: null,
  activeStudent: { id: null, name: '---', avatar: null },
  loading: true,
});

export const useLanguage = () => useContext(LanguageContext);
export const useUser = () => useContext(UserContext);

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const [lang, setLang] = useState<'en' | 'ph'>('en');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userData, setUserData] = useState<any>(null);
  const [activeStudent, setActiveStudent] = useState<ActiveStudent>({
    id: null,
    name: '---',
    avatar: null,
  });
  const [loading, setLoading] = useState(true);
  const [hasConsent, setHasConsent] = useState<boolean | null>(null);
  const langRef = useRef(lang);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  useEffect(() => {
    loadHapticsSetting();
    loadMotionSetting();
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('@bakas_consent')
      .then((value) => {
        if (active) setHasConsent(value === 'true');
      })
      .catch(() => {
        if (active) setHasConsent(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let unsubscribeUserDoc: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeUserDoc) {
        unsubscribeUserDoc();
        unsubscribeUserDoc = null;
      }

      setFirebaseUser(user);

      if (!user) {
        setUserData(null);
        setActiveStudent({ id: null, name: '---', avatar: null });
        setLoading(false);
        return;
      }

      // REAL-TIME FIRESTORE LISTENER
      const userRef = doc(db, 'users', user.uid);
      unsubscribeUserDoc = onSnapshot(
        userRef,
        (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data();
            setUserData(data);
            setActiveStudent({
              id: data.activeStudentId || null,
              name:
                data.activeStudentName ||
                (langRef.current === 'ph' ? 'Walang napiling bata' : 'No student selected'),
              avatar: data.activeStudentAvatar || null,
            });
          } else {
            setUserData(null);
            setActiveStudent({ id: null, name: '---', avatar: null });
          }
          setLoading(false);
        },
        (error) => {
          console.log('Realtime listener error handled gracefully:', error.message);
          setLoading(false);
        }
      );
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeUserDoc) unsubscribeUserDoc();
    };
  }, []);

  // AUTOMATIC AUTH & ROLE-SWITCH NAVIGATION GUARD
  useEffect(() => {
    if (loading) return;

    const rootGroup = segments[0];
    const isAuthRoute = !rootGroup || rootGroup === '(auth)';
    const inTabs = rootGroup === '(tabs)';

    // 0. Privacy notice must be accepted once before anything else.
    if (hasConsent === false && rootGroup !== 'onboarding') {
      router.replace('/onboarding');
      return;
    }

    // 1. Kapag hindi naka-login (o nag-logout) at nasa loob ng tabs:
    // Rekta sa User Selection screen para malayang makapili uli ng Role (Teacher/Admin/Parent)
    if (!firebaseUser && inTabs) {
      router.replace('/(auth)/user-selection');
      return;
    }

    // 2. Kapag naka-login, approved ang status, at nagtatangkang pumunta sa auth/welcome screen:
    // Automatic redirect papuntang tabs
    if (firebaseUser && isAuthRoute && userData?.status === 'approved') {
      router.replace('/(tabs)');
    }
  }, [firebaseUser, userData, loading, hasConsent, segments, router]);

  // Visual Loader habang nagse-sync sa Firebase
  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <LanguageContext.Provider value={{ lang, setLang }}>
        <UserContext.Provider value={{ firebaseUser, userData, activeStudent, loading }}>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
          <Stack.Screen name="onboarding" />
            <Stack.Screen name="(auth)/user-selection" />
            <Stack.Screen name="(auth)/login" />
            <Stack.Screen name="(auth)/signup" />
            <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
            <Stack.Screen name="parent-dashboard" />
          </Stack>
        </UserContext.Provider>
      </LanguageContext.Provider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: COLORS.cream,
    justifyContent: 'center',
    alignItems: 'center',
  },
});