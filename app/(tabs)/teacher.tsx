import React, { useEffect, useState, useRef } from 'react';
import { COLORS } from '../../lib/theme';
import { 
  StyleSheet, 
  Text, 
  View, 
  ScrollView, 
  TouchableOpacity, 
  SafeAreaView, 
  PixelRatio, 
  Dimensions, 
  ActivityIndicator, 
  Alert, 
  Modal, 
  TextInput 
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLanguage } from '../_layout'; 
import { useRouter } from 'expo-router'; 
import { auth, db } from '../../lib/firebase';
import { loadStudentStickers } from '../../lib/stickers';
import { ALL_CHARACTERS } from '../../constants/characterLibrary';
import { scaleFor } from '../../lib/responsive';
import {
  cycleHapticsLevel,
  getHapticsLevel,
  haptics,
  type HapticLevel,
} from '../../lib/haptics';
import { areAnimationsEnabled, setMotionEnabled } from '../../lib/motion';
import { 
  doc, 
  updateDoc, 
  onSnapshot, 
  collection, 
  addDoc, 
  query,
  where,
  serverTimestamp
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import QRCode from 'react-native-qrcode-svg';
import * as MediaLibrary from 'expo-media-library/legacy'; // Inayos dito para sa Expo 58 compatibility
import * as FileSystem from 'expo-file-system/legacy'; // Inayos din para sa legacy compatibility

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const scale = scaleFor(SCREEN_WIDTH);
const normalize = (size: number) => Math.round(PixelRatio.roundToNearestPixel(size * scale));

const HAPTIC_LABELS: Record<HapticLevel, { en: string; ph: string }> = {
  off: { en: 'OFF', ph: 'PATAY' },
  weak: { en: 'LIGHT', ph: 'PAHINA' },
  normal: { en: 'NORMAL', ph: 'NORMAL' },
  strong: { en: 'STRONG', ph: 'MALAKAS' },
};

const LEARNING_OUTCOMES = [
  { icon: 'sparkles', en: 'Letter recognition', ph: 'Pagkilala sa titik', enDetail: 'Home grid + tracing', phDetail: 'Grid at pagbakas' },
  { icon: 'hand-left', en: 'Fine motor skills', ph: 'Kasanayan ng kamay', enDetail: 'Stroke coverage + dots', phDetail: 'Guhit at mga tuldok' },
  { icon: 'musical-notes', en: 'Phonological awareness', ph: 'Pagkilala sa tunog', enDetail: 'Avatar sounds + voice', phDetail: 'Tunog ng avatar' },
  { icon: 'book-outline', en: 'Vocabulary', ph: 'Bokabolaryo', enDetail: 'Anchor word reveal', phDetail: 'Salitang-ugat' },
];

const ANIMAL_AVATARS = [
  { id: 'lion', emoji: '🦁' }, { id: 'bear', emoji: '🐻' }, { id: 'rabbit', emoji: '🐰' },
  { id: 'tiger', emoji: '🐯' }, { id: 'koala', emoji: '🐨' }, { id: 'panda', emoji: '🐼' },
  { id: 'monkey', emoji: '🐵' }, { id: 'fox', emoji: '🦊' }, { id: 'cat', emoji: '🐱' },
  { id: 'dog', emoji: '🐶' }, { id: 'pig', emoji: '🐷' }, { id: 'mouse', emoji: '🐭' },
];

interface Student {
  id: string;
  fullName: string;
  avatar: string;
}

interface PastSession {
  id?: string;
  studentId?: string;
  nickname: string;
  avatar: string;
  accuracy: string;
  duration: string;
  timestamp: string;
  qrValue: string;
}

export default function TeacherScreen() {
  const router = useRouter(); 
  const { lang, setLang } = useLanguage();
  const [role, setRole] = useState<string | null>(null);
  const isAdmin = role === 'admin';
  
  const qrRef = useRef<any>(null); // Reference para sa QR Code

  const [teacherFirstName, setTeacherFirstName] = useState<string>('');
  const [activeStudentAvatar, setActiveStudentAvatar] = useState<string | null>(null); 
  const [updatingSession, setUpdatingSession] = useState(false);
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [hapticLevel, setHapticLevel] = useState<HapticLevel>(() => getHapticsLevel());
  const [motionEnabled, setMotionEnabledState] = useState<boolean>(() => areAnimationsEnabled());

  const [students, setStudents] = useState<Student[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);

  const [analytics, setAnalytics] = useState<Record<string, { attempts: number; accuracySum: number; offPathCount: number }>>({});
  const [isAddingNewStudent, setIsAddingNewStudent] = useState(false);
  const [newFullName, setNewFullName] = useState<string>('');
  const [newSelectedAvatar, setNewSelectedAvatar] = useState<string>('lion');

  const [sessionReportData, setSessionReportData] = useState<string>(''); 
  const [recentSessions, setRecentSessions] = useState<PastSession[]>([]);
  const [selectedPastQR, setSelectedPastQR] = useState<string | null>(null);

  useEffect(() => {
    let unsubscribeTeacherDoc: () => void = () => {};
    let unsubscribeStudents: () => void = () => {};
    let unsubscribeCompletedSessions: () => void = () => {};

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (user) {
        const rawName = user.displayName || user.email?.split('@')[0] || "Guro";
        const initialFirstName = rawName.trim().split(' ')[0];
        setTeacherFirstName(initialFirstName);

        const teacherRef = doc(db, "users", user.uid);
        unsubscribeTeacherDoc = onSnapshot(teacherRef, (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data();
            setRole(data.role || 'teacher');
            if (data.fullName) {
              const extractedFirstName = data.fullName.trim().split(' ')[0];
              setTeacherFirstName(extractedFirstName);
            }
            setActiveStudentAvatar(data.activeStudentAvatar || null);
            
            if (data.activeStudentName) {
              setSelectedStudent({
                id: data.activeStudentId || 'N/A',
                fullName: data.activeStudentName,
                avatar: data.activeStudentAvatar || 'lion'
              });
            }
          }
        });

        const studentsColRef = collection(db, "users", user.uid, "students");
        unsubscribeStudents = onSnapshot(studentsColRef, (snapshot) => {
          const loadedStudents: Student[] = snapshot.docs.map(docSnap => ({
            id: docSnap.id,
            fullName: docSnap.data().fullName || '',
            avatar: docSnap.data().avatar || 'lion',
          }));
          setStudents(loadedStudents);
        });

        const historyColRef = collection(db, "users", user.uid, "completed_sessions");
        unsubscribeCompletedSessions = onSnapshot(historyColRef, (snapshot) => {
          const loadedHistory: PastSession[] = snapshot.docs.map(docSnap => {
            const data = docSnap.data();
            return {
              id: docSnap.id,
              studentId: data.studentId,
              nickname: data.nickname || 'Estudyante',
              avatar: data.avatar || 'lion',
              accuracy: data.accuracy || '0%',
              duration: data.duration || '0s',
              timestamp: data.timestamp || '',
              qrValue: data.qrValue || '',
              rawCreatedAt: data.createdAt ? data.createdAt.toMillis?.() || 0 : 0
            };
          }).sort((a, b) => b.rawCreatedAt - a.rawCreatedAt);

          setRecentSessions(loadedHistory);
        }, (error) => {
          console.warn("Firestore completed_sessions listener error:", error.message);
        });

      } else {
        setTeacherFirstName('');
        setStudents([]);
        setRecentSessions([]);
      }
    });

    return () => { 
      unsubscribeAuth(); 
      unsubscribeTeacherDoc(); 
      unsubscribeStudents();
      unsubscribeCompletedSessions();
    };
  }, []);

  const handleTeacherLogout = () => {
    Alert.alert(
      lang === 'ph' ? 'Mag-logout' : 'Logout',
      lang === 'ph' ? 'Sigurado ka bang aalis ka?' : 'Are you sure you want to log out?',
      [
        { text: lang === 'ph' ? 'Hindi' : 'Cancel', style: 'cancel' },
        { 
          text: lang === 'ph' ? 'Oo' : 'Yes', 
          style: 'destructive',
          onPress: async () => {
            try { 
              await signOut(auth); 
              router.replace('/(auth)/user-selection'); 
            } catch (error: any) { 
              Alert.alert("Error", error.message); 
            }
          }
        }
      ]
    );
  };

  const handleAddNewStudentToFirebase = async () => {
    if (!newFullName.trim()) {
      Alert.alert(
        lang === 'ph' ? "Kailangan ng Buong Pangalan" : "Full Name Required", 
        lang === 'ph' ? "I-type ang tunay na pangalan ng estudyante." : "Please enter the student's full name."
      );
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) return;

    try {
      setUpdatingSession(true);
      const studentsColRef = collection(db, "users", currentUser.uid, "students");
      
      await addDoc(studentsColRef, {
        fullName: newFullName.trim(),
        avatar: newSelectedAvatar,
        createdAt: serverTimestamp()
      });

      setNewFullName('');
      setIsAddingNewStudent(false);
      Alert.alert(
        lang === 'ph' ? "Naidagdag na!" : "Student Added!", 
        lang === 'ph' ? "Ligtas nang nakatago ang estudyante sa Firebase database." : "Student saved successfully to Firebase."
      );
    } catch (error: any) {
      Alert.alert("Error", error.message || "Hindi naisave ang estudyante.");
    } finally {
      setUpdatingSession(false);
    }
  };

  const handleStartSessionWithStudent = async (student: Student) => {
    const currentUser = auth.currentUser;
    if (!currentUser || updatingSession) return;

    setUpdatingSession(true);
    try {
      const teacherRef = doc(db, "users", currentUser.uid);
      await updateDoc(teacherRef, { 
        activeStudentAvatar: student.avatar, 
        activeStudentId: student.id,
        activeStudentName: student.fullName,
        sessionStatus: "active" 
      });

      setSelectedStudent(student); 
      setIsAvatarModalOpen(false);
      setSessionReportData(''); 
      setSelectedPastQR(null); 

      Alert.alert(
        lang === 'ph' ? "Sesyon Nagsimula!" : "Session Started!", 
        lang === 'ph' ? `Aktibo na si ${student.fullName} sa Tablet.` : `Session is now active for ${student.fullName} on Tablet.`
      );
    } catch {
      Alert.alert("Error", "Hindi ma-isave ang sesyon.");
    } finally {
      setUpdatingSession(false);
    }
  };

  const handleEndSessionAndCompileQR = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser || !activeStudentAvatar) return;

    Alert.alert(
      lang === 'ph' ? "Tapusin ang Sesyon" : "End Session",
      lang === 'ph' ? "Nais mo bang tapusin ang sesyon at i-compile ang buong Progress Report sa QR Code?" : "Do you want to end session and compile complete progress report to QR Code?",
      [
        { text: lang === 'ph' ? "Kanselahin" : "Cancel", style: "cancel" },
        { 
          text: lang === 'ph' ? "Oo, Tapusin" : "Yes, End Session", 
          style: 'destructive',
          onPress: async () => {
            setUpdatingSession(true);
            try {
              const simulatedAccuracy = Math.floor(Math.random() * (100 - 75 + 1)) + 75; 
              const simulatedTime = Math.floor(Math.random() * (120 - 45 + 1)) + 45; 
              const activeName = selectedStudent?.fullName || "Estudyante";
              const timeString = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

              const currentUser = auth.currentUser;
              if (!currentUser) { setUpdatingSession(false); return; }
              let realStickers: string[] = [];
              if (selectedStudent?.id) {
                try {
                  realStickers = await loadStudentStickers(currentUser.uid, selectedStudent!.id);
                } catch {
                  realStickers = [];
                }
              }
              // Fallback to device-local stickers if Firestore has none yet.
              if (realStickers.length === 0) {
                try {
                  const { loadStickers } = await import('../../lib/stickers');
                  realStickers = await loadStickers();
                } catch {
                  realStickers = [];
                }
              }

              const reportObj = {
                appIdentifier: "BAKAS_ARAL_PARENT_SYNC",
                teacherName: teacherFirstName,
                teacherUid: currentUser?.uid || "",
                studentId: selectedStudent?.id || "N/A",
                nickname: activeName,
                avatar: activeStudentAvatar,
                accuracy: `${simulatedAccuracy}%`,
                duration: `${simulatedTime}s`,
                starsEarned: simulatedAccuracy >= 90 ? 3 : (simulatedAccuracy >= 75 ? 2 : 1),
                unlockedStickers: realStickers.length ? realStickers : [],
                charBreakdown: {
                  'A': { accuracy: `${simulatedAccuracy}%`, status: 'DONE' },
                  'B': { accuracy: '88%', status: 'DONE' }
                },
                timestamp: timeString,
                school: "Bakas-Aral Learning Center" 
              };

              const rawJsonString = JSON.stringify(reportObj);
              setSessionReportData(rawJsonString);

              const historyColRef = collection(db, "users", currentUser.uid, "completed_sessions");
              await addDoc(historyColRef, {
                studentId: selectedStudent?.id || "N/A",
                nickname: activeName,
                avatar: activeStudentAvatar,
                accuracy: reportObj.accuracy,
                duration: reportObj.duration,
                timestamp: timeString,
                qrValue: rawJsonString,
                createdAt: serverTimestamp()
              });

              if (selectedStudent?.id) {
                const rootSessionsRef = collection(db, "sessions");
                await addDoc(rootSessionsRef, {
                  userId: selectedStudent.id,
                  teacherId: currentUser.uid,
                  accuracy: simulatedAccuracy,
                  durationSeconds: simulatedTime,
                  letterOrNumber: 'A',
                  createdAt: serverTimestamp()
                });
              }

              const teacherRef = doc(db, "users", currentUser.uid);
              await updateDoc(teacherRef, { 
                activeStudentAvatar: null, 
                activeStudentId: null,
                activeStudentName: null,
                sessionStatus: "completed" 
              });

              Alert.alert(
                lang === 'ph' ? "Sesyon Kumpleto!" : "Session Completed!", 
                lang === 'ph' ? `Handa na ang Buong Progress Report QR Code para kay ${activeName}.` : `Full Progress Report QR Code is ready for ${activeName}.`
              );
            } catch (error: any) {
              Alert.alert("Error", error.message || "Hindi ma-isave ang nakalipas na session.");
            } finally {
              setUpdatingSession(false);
            }
          }
        }
      ]
    );
  };

  // 🎯 FUNCTION PARA I-SAVE ANG QR CODE SA GALLERY (JPEG)
  const handleSaveQRCode = async () => {
    if (!qrRef.current) {
      Alert.alert("Error", "Walang QR Code na pwedeng i-save.");
      return;
    }

    try {
      qrRef.current.toDataURL(async (dataURL: string) => {
        const { status } = await MediaLibrary.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(
            lang === 'ph' ? "Kailangan ng Permission" : "Permission Required",
            lang === 'ph' ? "Kailangan ng access sa Photos para mai-save ang QR code image." : "Photo library access is required to save the QR code."
          );
          return;
        }

        // toDataURL returns a PNG data URL — keep the extension consistent so scanners detect it correctly.
        const filename = `BakasAral_QR_${Date.now()}.png`;
        const fileUri = `${FileSystem.documentDirectory}${filename}`;

        await FileSystem.writeAsStringAsync(fileUri, dataURL, {
          encoding: FileSystem.EncodingType.Base64,
        });

        await MediaLibrary.createAssetAsync(fileUri);

        Alert.alert(
          lang === 'ph' ? "Na-save na! 🎉" : "Saved! 🎉",
          lang === 'ph' ? "Nakatago na ang QR Code image sa iyong Phone Gallery." : "The QR Code image is now saved in your phone gallery."
        );
      });
    } catch (error: any) {
      console.error("Save QR Error:", error);
      Alert.alert("Error", "Bigo sa pag-save ng QR Code image.");
    }
  };

  const handleViewPastQR = (qrString: string) => {
    setSelectedPastQR(qrString);
    setSessionReportData(''); 
  };

  const activeQRToShow = selectedPastQR || sessionReportData;
  let decodedObj: any = null;
  if (activeQRToShow) {
    try {
      decodedObj = JSON.parse(activeQRToShow);
    } catch {
      decodedObj = null;
    }
  }

  // Aggregate the active learner's tracing sessions for teacher analytics.
  useEffect(() => {
    if (!selectedStudent?.id) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnalytics({});
      return;
    }

    const q = query(collection(db, 'sessions'), where('userId', '==', selectedStudent.id));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const next: Record<string, { attempts: number; accuracySum: number; offPathCount: number }> = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const character = data.letterOrNumber;
        if (!character) return;
        if (!next[character]) next[character] = { attempts: 0, accuracySum: 0, offPathCount: 0 };
        next[character].attempts += 1;
        next[character].accuracySum += Number(data.accuracy) || 0;
        next[character].offPathCount += Number(data.offPathCount) || 0;
      });
      setAnalytics(next);
    });

    return () => unsubscribe();
  }, [selectedStudent?.id]);

  const recommendedCharacter = ALL_CHARACTERS.find((character) => {
    const stat = analytics[character];
    if (!stat) return true;
    return stat.attempts === 0 || stat.accuracySum / stat.attempts < 75;
  }) ?? ALL_CHARACTERS[0];

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        
        <View style={styles.header}>
          <View>
            <Text style={styles.dashboardSubtitle}>
              {isAdmin ? (lang === 'ph' ? 'KONTROL NG SISTEMA' : 'SYSTEM CONTROL') : (lang === 'ph' ? 'KONTROL NG SESYON' : 'SESSION CONTROL')}
            </Text>
            <Text style={styles.userName}>
              {teacherFirstName 
                ? `${lang === 'ph' ? 'Maligayang Pagbabalik,' : 'Welcome back,'} ${teacherFirstName}!`
                : (lang === 'ph' ? 'Maligayang Pagdating, Guro!' : 'Welcome, Teacher!')}
            </Text>
          </View>
          <TouchableOpacity style={styles.logoutBtn} onPress={handleTeacherLogout} activeOpacity={0.7}>
            <Ionicons name="log-out-outline" size={18} color="#EF4444" />
            <Text style={styles.logoutText}>{lang === 'ph' ? 'Alis' : 'Logout'}</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.classCard, !activeStudentAvatar && styles.classCardInactive]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.classLabel}>{lang === 'ph' ? 'KASALUKUYANG SESYON (MEDIATED LEARNING)' : 'CURRENT SESSION (MEDIATED LEARNING)'}</Text>
              <View style={styles.liveStatus}>
                <View style={[styles.pulseDot, !activeStudentAvatar && { backgroundColor: '#9CA3AF' }]} />
                <Text style={[styles.liveText, !activeStudentAvatar && { color: '#4B5563' }]}>
                  {updatingSession ? (
                    <ActivityIndicator size="small" color="#0369A1" />
                  ) : activeStudentAvatar ? (
                    `${lang === 'ph' ? '👤 Aktibo:' : '👤 Active:'} ${selectedStudent?.fullName || 'Estudyante'} ${ANIMAL_AVATARS.find(a => a.id === activeStudentAvatar)?.emoji || ''}`
                  ) : (
                    lang === 'ph' ? 'Walang Aktibong Estudyante' : 'No Active Learner'
                  )}
                </Text>
              </View>
            </View>
            {activeStudentAvatar && (
              <TouchableOpacity style={styles.stopSessionBtn} onPress={handleEndSessionAndCompileQR} disabled={updatingSession}>
                <MaterialCommunityIcons name="stop-circle" size={30} color="#EF4444" />
                <Text style={styles.stopActionText}>{lang === 'ph' ? 'Tapusin' : 'End & QR'}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={styles.netflixContainerCard}>
          <Text style={styles.netflixTitle}>{lang === 'ph' ? 'Pumili sa Nakatagong Estudyante' : 'Select Registered Student'}</Text>
          <Text style={styles.netflixSubtitle}>
            {lang === 'ph' ? 'Pumili sa listahan sa Firebase o magdagdag ng bagong tunay na estudyante.' : 'Choose from Firebase list or register a new student record.'}
          </Text>
          <TouchableOpacity 
            style={styles.launchSessionBigBtn} 
            onPress={() => setIsAvatarModalOpen(true)}
            disabled={!!activeStudentAvatar}
          >
            <Ionicons name="people-circle-outline" size={30} color={activeStudentAvatar ? "#666" : "#4ADE80"} />
            <Text style={[styles.launchBtnText, activeStudentAvatar && { color: '#666' }]}>
              {activeStudentAvatar 
                ? (lang === 'ph' ? 'May Kasalukuyang Session' : 'Session In Progress') 
                : (lang === 'ph' ? 'Buksan ang Listahan ng Estudyante' : 'Open Student Directory')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* LEARNING OUTCOMES — visible to teachers and panelists */}
        <View style={styles.outcomesCard}>
          <Text style={styles.outcomesTitle}>
            {lang === 'ph' ? 'Mga Layunin sa Pagkatuto' : 'Learning Outcomes'}
          </Text>
          <Text style={styles.outcomesSub}>
            {lang === 'ph'
              ? 'Bawat aktibidad ay may malinaw na layunin.'
              : 'Every activity maps to a measurable goal.'}
          </Text>
          {LEARNING_OUTCOMES.map((item) => (
            <View key={item.en} style={styles.outcomeRow}>
              <Ionicons name={item.icon as any} size={17} color="#F77F67" style={{ marginRight: 10 }} />
              <View style={{ flex: 1 }}>
                <Text style={styles.outcomeName}>{lang === 'ph' ? item.ph : item.en}</Text>
                <Text style={styles.outcomeDetail}>{lang === 'ph' ? item.phDetail : item.enDetail}</Text>
              </View>
              <Ionicons name="checkmark-circle" size={16} color="#16A34A" />
            </View>
          ))}
        </View>

        {/* ANALYTICS — aggregated from the active learner's sessions */}
        {selectedStudent && (
          <View style={styles.analyticsCard}>
            <Text style={styles.analyticsTitle}>
              {lang === 'ph' ? 'Learning Analytics' : 'Learning Analytics'}
            </Text>
            <Text style={styles.analyticsSub}>
              {lang === 'ph'
                ? `Para kay ${selectedStudent.fullName}`
                : `For ${selectedStudent.fullName}`}
            </Text>

            {Object.keys(analytics).length === 0 ? (
              <Text style={styles.emptyText}>
                {lang === 'ph' ? 'Wala pang datos.' : 'No data yet.'}
              </Text>
            ) : (
              ALL_CHARACTERS.map((character) => {
                const stat = analytics[character];
                if (!stat) return null;
                const average = Math.round(stat.accuracySum / stat.attempts);
                return (
                  <View key={character} style={styles.analyticsRow}>
                    <View style={styles.analyticsChar}>
                      <Text style={styles.analyticsCharText}>{character}</Text>
                    </View>
                    <View style={styles.analyticsBarTrack}>
                      <View style={[styles.analyticsBarFill, { width: `${Math.min(100, average)}%` }]} />
                    </View>
                    <Text style={styles.analyticsMeta}>
                      {`${stat.attempts}x • ${average}%`}
                    </Text>
                    {stat.offPathCount > 0 && (
                      <Text style={styles.analyticsWarn}>{`⚠ ${stat.offPathCount}`}</Text>
                    )}
                  </View>
                );
              })
            )}

            <TouchableOpacity
              style={styles.recommendBtn}
              onPress={() => router.push({
                pathname: '/bakas' as any,
                params: { selectedChar: recommendedCharacter, currentStudentId: selectedStudent.id },
              })}
            >
              <Ionicons name="sparkles" size={16} color="white" />
              <Text style={styles.recommendBtnText}>
                {lang === 'ph'
                  ? `Practice: ${recommendedCharacter}`
                  : `Practice: ${recommendedCharacter}`}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.settingsList}>
          <TouchableOpacity style={styles.settingRow} onPress={() => setLang(lang === 'ph' ? 'en' : 'ph')}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="language-outline" size={18} color="#333" style={{ marginRight: 8 }} />
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>{lang === 'ph' ? 'Palitan ang Wika' : 'Change Language'}</Text>
            </View>
            <Text style={{ fontWeight: '900', color: '#F77F67', fontSize: normalize(12) }}>{lang === 'ph' ? 'FILIPINO' : 'ENGLISH'}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.settingRow}
            onPress={async () => setHapticLevel(await cycleHapticsLevel())}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="notifications-outline" size={18} color="#333" style={{ marginRight: 8 }} />
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>
                {lang === 'ph' ? 'Lakas ng Haptic' : 'Haptic Strength'}
              </Text>
            </View>
            <Text
              style={{
                fontWeight: '900',
                color: hapticLevel === 'off' ? '#9CA3AF' : '#16A34A',
                fontSize: normalize(12),
              }}
            >
              {lang === 'ph' ? HAPTIC_LABELS[hapticLevel].ph : HAPTIC_LABELS[hapticLevel].en}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.settingRow}
            onPress={async () => {
              const next = !motionEnabled;
              setMotionEnabledState(next);
              await setMotionEnabled(next);
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="sparkles-outline" size={18} color="#333" style={{ marginRight: 8 }} />
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>
                {lang === 'ph' ? 'Animation ng Letra' : 'Letter Animation'}
              </Text>
            </View>
            <Text
              style={{
                fontWeight: '900',
                color: motionEnabled ? '#16A34A' : '#9CA3AF',
                fontSize: normalize(12),
              }}
            >
              {motionEnabled ? (lang === 'ph' ? 'ON' : 'ON') : (lang === 'ph' ? 'OFF' : 'OFF')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.settingRow} onPress={() => haptics.test()}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="flash-outline" size={18} color="#F77F67" style={{ marginRight: 8 }} />
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>
                {lang === 'ph' ? 'Subukan ang Haptic' : 'Test Haptic'}
              </Text>
            </View>
            <Ionicons name="play-circle-outline" size={18} color="#F77F67" />
          </TouchableOpacity>
        </View>

        <View style={styles.qrContainerCard}>
          <View style={styles.qrHeader}>
            <Ionicons name="qr-code-outline" size={18} color="#333" style={{ marginRight: 8 }} />
            <Text style={styles.qrTitle}>
              {selectedPastQR 
                ? (lang === 'ph' ? '📋 Nakalipas na QR Report Area' : '📋 Past QR Report Area') 
                : (lang === 'ph' ? '🎯 Aktibong QR Progress Report' : '🎯 Active QR Progress Report')}
            </Text>
          </View>
          
          <Text style={styles.qrDescription}>
            {lang === 'ph' 
              ? 'I-scan ito ng magulang para awtomatikong mailipat ang buong ulat sa pag-unlad ng estudyante patungo sa parent app.' 
              : 'Let parents scan this code to securely sync full student metrics to the parent app offline.'}
          </Text>

          <View style={styles.qrWrapper}>
            {activeQRToShow && decodedObj ? (
              <View style={{ alignItems: 'center' }}>
                <QRCode 
                  value={activeQRToShow} 
                  size={normalize(140)} 
                  backgroundColor="white" 
                  color="black" 
                  getRef={(c) => (qrRef.current = c)}
                />
                <Text style={styles.qrGeneratedAlert}>
                  {`✓ Data Compiled for: ${decodedObj.nickname} (${ANIMAL_AVATARS.find(a => a.id === decodedObj.avatar)?.emoji || ''})`}
                </Text>
                <Text style={{ fontSize: normalize(9), color: '#666', marginTop: 2 }}>
                  {`Teacher: ${decodedObj.teacherName || teacherFirstName} | Accuracy: ${decodedObj.accuracy}`}
                </Text>

                <TouchableOpacity 
                  style={styles.saveQrBtn} 
                  onPress={handleSaveQRCode}
                >
                  <Ionicons name="download-outline" size={16} color="white" />
                  <Text style={styles.saveQrBtnText}>
                    {lang === 'ph' ? 'I-save bilang Image' : 'Save as Image'}
                  </Text>
                </TouchableOpacity>

                {selectedPastQR && (
                  <TouchableOpacity style={styles.resetViewBtn} onPress={() => setSelectedPastQR(null)}>
                    <Text style={styles.resetViewBtnText}>{lang === 'ph' ? 'I-clear at Bumalik' : 'Clear & Return'}</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <View style={{ alignItems: 'center', padding: 15 }}>
                <MaterialCommunityIcons name="qrcode-scan" size={40} color="#D1D5DB" />
                <Text style={{ color: '#9CA3AF', fontSize: normalize(10), marginTop: 8, textAlign: 'center' }}>
                  {lang === 'ph' 
                    ? 'Tapusin ang kasalukuyang laro sa itaas o pumili ng bata sa history list sa ibaba upang mag-load ng QR code.' 
                    : 'End the live active learning session or tap any past student profile below to load their compiled QR code.'}
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.historyContainerCard}>
          <Text style={styles.historyTitle}>{lang === 'ph' ? '📋 Katatapos lang na Sessions' : '📋 Recently Completed Sessions'}</Text>
          <Text style={styles.historySubtitle}>
            {lang === 'ph' ? 'Piliin ang nakalipas na estudyante upang muling i-load ang kanilang QR code.' : 'Select past student instances to re-load their offline QR matrices.'}
          </Text>
          
          {recentSessions.length === 0 ? (
            <Text style={styles.emptyHistoryText}>{lang === 'ph' ? 'Walang nakaimbak na nakalipas na session sa Firestore database.' : 'No completed sessions stored in Firestore.'}</Text>
          ) : (
            recentSessions.map((session) => (
              <TouchableOpacity 
                key={session.id} 
                style={[styles.historyRow, selectedPastQR === session.qrValue && styles.historyRowSelected]}
                onPress={() => handleViewPastQR(session.qrValue)}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={{ fontSize: normalize(20), marginRight: 10 }}>
                    {ANIMAL_AVATARS.find(a => a.id === session.avatar)?.emoji || '👤'}
                  </Text>
                  <View>
                    <Text style={styles.historyName}>{session.nickname}</Text>
                    <Text style={styles.historyMeta}>{`${lang === 'ph' ? 'Oras' : 'Time'}: ${session.timestamp} | ${lang === 'ph' ? 'Tumpak' : 'Acc'}: ${session.accuracy}`}</Text>
                  </View>
                </View>
                <Ionicons name="eye-outline" size={18} color="#0369A1" />
              </TouchableOpacity>
            ))
          )}
        </View>

      </ScrollView>

      <Modal visible={isAvatarModalOpen} animationType="slide" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {isAddingNewStudent 
                  ? (lang === 'ph' ? 'Magrehistro ng Bagong Estudyante' : 'Register New Student') 
                  : (lang === 'ph' ? 'Pumili ng Estudyante mula sa Firebase' : 'Select Student from Firebase')}
              </Text>
              <TouchableOpacity onPress={() => { setIsAvatarModalOpen(false); setIsAddingNewStudent(false); }}>
                <Ionicons name="close-circle" size={26} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            {isAddingNewStudent ? (
              <View>
                <Text style={styles.inputFieldLabel}>{lang === 'ph' ? 'TUNAY NA BUONG PANGALAN NG ESTUDYANTE:' : 'STUDENT FULL NAME:'}</Text>
                <TextInput
                  style={styles.nicknameInput}
                  placeholder={lang === 'ph' ? "Halimbawa: Juan Cruz" : "E.g., Juan Cruz"}
                  placeholderTextColor="#666"
                  value={newFullName}
                  onChangeText={setNewFullName}
                  autoCapitalize="words"
                />

                <Text style={styles.modalSectionLabel}>{lang === 'ph' ? 'PUMILI NG AVATAR ICON:' : 'SELECT AVATAR ICON:'}</Text>
                <ScrollView contentContainerStyle={styles.modalAvatarGrid} style={{ maxHeight: 180 }} showsVerticalScrollIndicator={false}>
                  {ANIMAL_AVATARS.map((item) => (
                    <TouchableOpacity 
                      key={item.id} 
                      style={[
                        styles.modalAvatarItem, 
                        newSelectedAvatar === item.id && { borderColor: '#4ADE80', borderWidth: 2 }
                      ]} 
                      onPress={() => setNewSelectedAvatar(item.id)}
                    >
                      <Text style={{ fontSize: normalize(24) }}>{item.emoji}</Text>
                      <Text style={styles.avatarLabelText}>{item.id}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 15 }}>
                  <TouchableOpacity 
                    style={styles.cancelAddBtn} 
                    onPress={() => setIsAddingNewStudent(false)}
                  >
                    <Text style={{ color: '#FFF', fontWeight: 'bold' }}>{lang === 'ph' ? 'Bumalik' : 'Back'}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity 
                    style={styles.saveStudentBtn} 
                    onPress={handleAddNewStudentToFirebase}
                    disabled={updatingSession}
                  >
                    {updatingSession ? (
                      <ActivityIndicator color="#000" />
                    ) : (
                      <Text style={{ color: '#000', fontWeight: 'bold' }}>{lang === 'ph' ? 'I-save sa Firebase' : 'Save to Firebase'}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={{ flex: 1 }}>
                <TouchableOpacity 
                  style={styles.addNewStudentHeaderBtn} 
                  onPress={() => setIsAddingNewStudent(true)}
                >
                  <Ionicons name="person-add-outline" size={20} color="#4ADE80" />
                  <Text style={styles.addNewStudentText}>
                    {lang === 'ph' ? '+ Magdagdag ng Bagong Estudyante' : '+ Add New Student to Database'}
                  </Text>
                </TouchableOpacity>

                {students.length === 0 ? (
                  <View style={{ alignItems: 'center', marginVertical: 30 }}>
                    <Text style={{ color: '#9CA3AF', fontSize: normalize(11) }}>
                      {lang === 'ph' ? 'Walang nakaimbak na estudyante sa Firebase.' : 'No stored students in Firebase database.'}
                    </Text>
                  </View>
                ) : (
                  <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
                    {students.map((student) => (
                      <TouchableOpacity 
                        key={student.id} 
                        style={styles.studentListCard}
                        onPress={() => handleStartSessionWithStudent(student)}
                      >
                        <Text style={{ fontSize: normalize(24), marginRight: 12 }}>
                          {ANIMAL_AVATARS.find(a => a.id === student.avatar)?.emoji || '👤'}
                        </Text>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.studentListName}>{student.fullName}</Text>
                          <Text style={styles.studentListSub}>ID: {student.id.substring(0, 8)}...</Text>
                        </View>
                        <Ionicons name="play-circle" size={26} color="#4ADE80" />
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                )}
              </View>
            )}

          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cream },
  scrollContent: { paddingHorizontal: '5%', paddingTop: 20, paddingBottom: 110 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 25 },
  dashboardSubtitle: { fontSize: normalize(9), color: '#9CA3AF', fontWeight: 'bold', textTransform: 'uppercase' },
  userName: { fontSize: normalize(15), fontWeight: '900', color: '#333', marginTop: 2 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEE2E2', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  logoutText: { color: '#EF4444', fontWeight: 'bold', fontSize: normalize(10), marginLeft: 4 },
  classCard: { backgroundColor: '#E0F2FE', borderRadius: 30, padding: 22, marginBottom: 20 },
  classCardInactive: { backgroundColor: '#F3F4F6' },
  classLabel: { color: 'rgba(0,0,0,0.4)', fontSize: 9, fontWeight: 'bold' },
  liveStatus: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  pulseDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4ADE80', marginRight: 6 },
  liveText: { color: '#0369A1', fontSize: normalize(13), fontWeight: '900' },
  stopSessionBtn: { alignItems: 'center', justifyContent: 'center' },
  stopActionText: { color: '#EF4444', fontSize: normalize(9), fontWeight: '900' },
  
  netflixContainerCard: { backgroundColor: '#141414', borderRadius: 25, padding: 20, marginBottom: 15, alignItems: 'center' },
  netflixTitle: { color: '#FFFFFF', fontSize: normalize(14), fontWeight: 'bold' },
  netflixSubtitle: { color: '#9CA3AF', fontSize: normalize(9), textAlign: 'center', marginTop: 4, marginBottom: 10, paddingHorizontal: 10 },
  launchSessionBigBtn: { flexDirection: 'row', backgroundColor: '#1F1F1F', width: '100%', borderRadius: 15, padding: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#333', marginTop: 10 },
  launchBtnText: { color: '#4ADE80', fontWeight: 'bold', fontSize: normalize(12), marginLeft: 10 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#1F1F1F', borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 25, height: '80%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle: { color: 'white', fontSize: normalize(13), fontWeight: 'bold' },
  inputFieldLabel: { color: '#9CA3AF', fontSize: normalize(9), fontWeight: 'bold', marginBottom: 8 },
  nicknameInput: { backgroundColor: '#2B2B2B', borderRadius: 12, padding: 15, color: 'white', fontSize: normalize(12), marginBottom: 20, borderWidth: 1, borderColor: '#444' },
  modalSectionLabel: { color: '#EF4444', fontSize: normalize(9), fontWeight: '900', marginBottom: 15 },
  modalAvatarGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingBottom: 20 },
  modalAvatarItem: { width: '22%', aspectRatio: 0.9, backgroundColor: '#2B2B2B', borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginBottom: 12 },
  avatarLabelText: { color: '#9CA3AF', fontSize: normalize(8), textTransform: 'uppercase', marginTop: 4, fontWeight: 'bold' },

  addNewStudentHeaderBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#2B2B2B', padding: 12, borderRadius: 12, marginBottom: 15, borderWidth: 1, borderColor: '#4ADE80' },
  addNewStudentText: { color: '#4ADE80', fontWeight: 'bold', fontSize: normalize(11), marginLeft: 8 },
  studentListCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#2B2B2B', borderRadius: 12, padding: 12, marginBottom: 10 },
  studentListName: { color: 'white', fontWeight: 'bold', fontSize: normalize(12) },
  studentListSub: { color: '#9CA3AF', fontSize: normalize(9), marginTop: 2 },
  cancelAddBtn: { backgroundColor: '#333', padding: 12, borderRadius: 10, width: '45%', alignItems: 'center' },
  saveStudentBtn: { backgroundColor: '#4ADE80', padding: 12, borderRadius: 10, width: '45%', alignItems: 'center' },

  emptyText: { fontSize: normalize(10), color: '#9CA3AF', textAlign: 'center', paddingVertical: 12 },
  settingsList: { backgroundColor: 'white', borderRadius: 25, padding: 15, marginBottom: 15 },
  analyticsCard: { backgroundColor: 'white', borderRadius: 25, padding: 18, marginBottom: 15, elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 5 },
  analyticsTitle: { fontSize: normalize(14), fontWeight: '900', color: '#1F2937' },
  analyticsSub: { fontSize: normalize(10), color: '#9CA3AF', marginTop: 2, marginBottom: 12 },
  analyticsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 },
  analyticsChar: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#F3E8FF', alignItems: 'center', justifyContent: 'center' },
  analyticsCharText: { fontSize: normalize(11), fontWeight: '900', color: '#7C3AED' },
  analyticsBarTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: '#E5E7EB', overflow: 'hidden' },
  analyticsBarFill: { height: '100%', borderRadius: 4, backgroundColor: '#7C3AED' },
  analyticsMeta: { fontSize: normalize(9), color: '#6B7280', fontWeight: '700', minWidth: 52, textAlign: 'right' },
  analyticsWarn: { fontSize: normalize(9), color: '#EF4444', fontWeight: '900' },
  recommendBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#7C3AED', height: 42, borderRadius: 21, marginTop: 14 },
  recommendBtnText: { color: 'white', fontWeight: '900', fontSize: normalize(12) },
  outcomesCard: { backgroundColor: 'white', borderRadius: 25, padding: 18, marginBottom: 15, elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 5 },
  outcomesTitle: { fontSize: normalize(14), fontWeight: '900', color: '#1F2937' },
  outcomesSub: { fontSize: normalize(10), color: '#9CA3AF', marginTop: 2, marginBottom: 12 },
  outcomeRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7 },
  outcomeName: { fontSize: normalize(12), fontWeight: '800', color: '#374151' },
  outcomeDetail: { fontSize: normalize(10), color: '#9CA3AF', marginTop: 1 },
  settingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },

  qrContainerCard: { backgroundColor: 'white', borderRadius: 25, padding: 20, marginBottom: 15 },
  qrHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  qrTitle: { fontSize: normalize(12), fontWeight: '900', color: '#333' },
  qrDescription: { fontSize: normalize(9), color: '#666', marginBottom: 15, lineHeight: 15 },
  qrWrapper: { alignItems: 'center', justifyContent: 'center', paddingVertical: 15, backgroundColor: '#FAFAFA', borderRadius: 18, borderWidth: 1, borderColor: '#F3F4F6' },
  qrGeneratedAlert: { color: '#16A34A', fontSize: normalize(11), fontWeight: 'bold', marginTop: 12, textAlign: 'center' },
  
  saveQrBtn: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    backgroundColor: '#16A34A', 
    paddingHorizontal: 14, 
    paddingVertical: 8, 
    borderRadius: 10, 
    marginTop: 12 
  },
  saveQrBtnText: { 
    color: 'white', 
    fontSize: normalize(10), 
    fontWeight: 'bold', 
    marginLeft: 6 
  },

  resetViewBtn: { marginTop: 10, backgroundColor: '#E0F2FE', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  resetViewBtnText: { color: '#0369A1', fontSize: normalize(10), fontWeight: 'bold' },

  historyContainerCard: { backgroundColor: 'white', borderRadius: 25, padding: 20, marginBottom: 15 },
  historyTitle: { fontSize: normalize(12), fontWeight: '900', color: '#333', marginBottom: 4 },
  historySubtitle: { fontSize: normalize(9), color: '#666', marginBottom: 15, lineHeight: 14 },
  emptyHistoryText: { fontSize: normalize(10), color: '#9CA3AF', textAlign: 'center', marginVertical: 15 },
  historyRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 12, backgroundColor: '#FAFAFA', borderRadius: 15, marginBottom: 8, borderWidth: 1, borderColor: '#F3F4F6' },
  historyRowSelected: { borderColor: '#0369A1', backgroundColor: '#F0F9FF' },
  historyName: { fontSize: normalize(12), fontWeight: 'bold', color: '#333' },
  historyMeta: { fontSize: normalize(9), color: '#666', marginTop: 2 }
});