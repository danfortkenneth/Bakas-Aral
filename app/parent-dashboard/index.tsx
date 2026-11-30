import React, { useState, useEffect } from 'react';
import { COLORS } from '../../lib/theme';
import { 
  StyleSheet, 
  Text, 
  View, 
  ScrollView, 
  TouchableOpacity, 
  Dimensions, 
  PixelRatio, 
  Alert,
  ActivityIndicator
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions, scanFromURLAsync } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import jsQR from 'jsqr';
import { decode as decodeJpeg } from 'jpeg-js';
import { scaleFor } from '../../lib/responsive';
import { ALL_CHARACTERS } from '../../constants/characterLibrary';
import { useLanguage } from '../_layout';
import { areAnimationsEnabled, setMotionEnabled } from '../../lib/motion';
import { cycleHapticsLevel, getHapticsLevel, type HapticLevel } from '../../lib/haptics';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const scale = scaleFor(SCREEN_WIDTH);
const normalize = (size: number) => Math.round(PixelRatio.roundToNearestPixel(size * scale));

interface ChildProgressReport {
  nickname: string;
  avatar: string;
  accuracy: string;
  duration: string;
  starsEarned: number;
  unlockedStickers: string[];
  charBreakdown?: Record<string, { accuracy: string; status: string }>;
  timestamp: string;
  school: string;
}

export default function ParentsDashboardScreen() {
  const router = useRouter();
  const { lang, setLang } = useLanguage();
  const [permission, requestPermission] = useCameraPermissions();
  const [hapticLevel, setHapticLevel] = useState<HapticLevel>(() => getHapticsLevel());
  const [motionEnabled, setMotionEnabledState] = useState<boolean>(() => areAnimationsEnabled());
  const [loading, setLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [savedProgress, setSavedProgress] = useState<ChildProgressReport | null>(null);
  const [homePractice, setHomePractice] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;

    const loadLocalParentData = async () => {
      try {
        const activeProfile = await AsyncStorage.getItem('@parent_active_child');
        if (cancelled) return;
        if (activeProfile) {
          setSavedProgress(JSON.parse(activeProfile));
        }
        // Home practice history (no QR required) — always load.
        const history = await AsyncStorage.getItem('@parent_sync_history');
        if (!cancelled && history) {
          try {
            setHomePractice(JSON.parse(history));
          } catch {
            setHomePractice([]);
          }
        }
      } catch {
        console.error("Failed to load local storage data.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadLocalParentData();

    return () => {
      cancelled = true;
    };
  }, []);

  const processQRData = async (rawData: string) => {
    try {
      const parsedData = JSON.parse(rawData);

      if (parsedData.appIdentifier !== "BAKAS_ARAL_PARENT_SYNC") {
        Alert.alert("Invalid QR Code", "This QR code is not generated from the Bakas-Aral Teacher Dashboard.");
        return;
      }

      const fullReport: ChildProgressReport = {
        nickname: parsedData.nickname || "Student",
        avatar: (parsedData.avatar || "tiger").toLowerCase(),
        accuracy: parsedData.accuracy || "100%",
        duration: parsedData.duration || "0s",
        starsEarned: parsedData.starsEarned || 3,
        unlockedStickers: parsedData.unlockedStickers || [],
        charBreakdown: parsedData.charBreakdown || { 'A': { accuracy: parsedData.accuracy || '100%', status: 'DONE' } },
        timestamp: parsedData.timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        school: parsedData.school || "Bakas-Aral Learning Center"
      };

      await AsyncStorage.removeItem('@parent_active_child');
      await AsyncStorage.setItem('@parent_active_child', JSON.stringify(fullReport));

     // Save pairing info for future real-time sync (Phase 2+).
     if (parsedData.studentId && parsedData.teacherUid) {
       await AsyncStorage.setItem('@parent_paired_student', JSON.stringify({
         studentId: parsedData.studentId,
         teacherUid: parsedData.teacherUid,
       }));
     }

     // Bridge school stickers into local storage so the Sticker Album reflects them.
     if (Array.isArray(parsedData.unlockedStickers) && parsedData.unlockedStickers.length > 0) {
       try {
         const current = await AsyncStorage.getItem('@collected_stickers');
         const local = current ? JSON.parse(current) : [];
         const merged = [...new Set([...(Array.isArray(local) ? local : []), ...parsedData.unlockedStickers])];
         await AsyncStorage.setItem('@collected_stickers', JSON.stringify(merged));
       } catch {
         // Ignore merge failures.
       }
     }

      setSavedProgress(fullReport);
      setIsScanning(false);

      Alert.alert("Synchronization Successful 🎉", `Loaded the progress report for ${fullReport.nickname}.`);
    } catch (error) {
      console.warn("QR decode failed:", error);
      Alert.alert("QR Code Error", "Unable to decode the QR code data. Please ensure it originates from the Teacher Application.");
    }
  };

  const handleBarcodeScanned = ({ data }: { data: string }) => {
    processQRData(data);
  };

  const handleUploadQRImage = async () => {
    try {
      const currentPermission = await ImagePicker.getMediaLibraryPermissionsAsync();
      let isGranted = currentPermission.granted;

      if (!isGranted && currentPermission.canAskAgain) {
        const requested = await ImagePicker.requestMediaLibraryPermissionsAsync();
        isGranted = requested.granted;
      }

      if (!isGranted) {
        Alert.alert(
          "Photo Permission Required",
          "Access to Photo Library is blocked. Please allow access in Device Settings > Photos."
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
      });

      if (!result.canceled && result.assets && result.assets[0]) {
        const selectedImageUri = result.assets[0].uri;

        // 1. Native scanner — supports JPG, PNG, HEIC, WebP, etc.
        try {
          const scannedResults = await scanFromURLAsync(selectedImageUri, ['qr']);
          if (scannedResults && scannedResults.length > 0) {
            processQRData(scannedResults[0].data);
            return;
          }
        } catch (e) {
          console.log("Native scanning bypassed, attempting JS fallback:", e);
        }

        // 2. JS Fallback Scanner (May proteksyon sa SOI / non-JPEG errors)
        try {
          const file = new File(selectedImageUri);
          const byteArray = await file.bytes();

          let rawImageData;
          try {
            rawImageData = decodeJpeg(byteArray, { useTArray: true });
          } catch {
            Alert.alert(
              "No QR Code Found",
              "The selected image could not be read. Make sure the QR code is clear, complete, and well-lit — or scan it directly with the camera."
            );
            return;
          }

          const code = jsQR(
            Uint8ClampedArray.from(rawImageData.data),
            rawImageData.width,
            rawImageData.height
          );

          if (code && code.data) {
            processQRData(code.data);
          } else {
            Alert.alert(
              "No QR Code Found", 
              "Could not detect a valid QR Code in the selected image. Please ensure the image is clear and well-lit."
            );
          }
        } catch (decodeErr) {
          console.error("Error decoding JS QR:", decodeErr);
          Alert.alert(
            "Unreadable QR Code", 
            "Unable to process the image. Please try taking a screenshot or selecting a clearer JPEG image."
          );
        }
      }
    } catch (e) {
      console.log("Gallery picker error or cancelled:", e);
    }
  };

  const handleLogoutToUserSelection = () => {
    Alert.alert(
      "Exit Portal",
      "Are you sure you want to log out and return to the User Selection screen?",
      [
        { text: "Cancel", style: "cancel" },
        { 
          text: "Log Out", 
          style: "destructive", 
          onPress: async () => {
            await AsyncStorage.removeItem('@parent_active_child');
            setSavedProgress(null);
            router.replace('/(auth)/user-selection' as any);
          } 
        }
      ]
    );
  };

  const getAvatarEmoji = (avatar: string) => {
    const cleanAvatar = (avatar || '').toLowerCase();
    switch (cleanAvatar) {
      case 'tiger': return '🐯';
      case 'lion': return '🦁';
      case 'bear': return '🐻';
      case 'rabbit': return '🐰';
      case 'panda': return '🐼';
      case 'fox': return '🦊';
      case 'koala': return '🐨';
      case 'monkey': return '🐵';
      case 'cat': return '🐱';
      case 'dog': return '🐶';
      case 'pig': return '🐷';
      case 'mouse': return '🐭';
      default: return '👶';
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#F77F67" />
        <Text style={{ marginTop: 10, color: '#666' }}>Loading Parent Portal...</Text>
      </View>
    );
  }

  if (isScanning) {
    if (!permission) return <View style={styles.center}><Text>Requesting Camera permission...</Text></View>;

    if (!permission.granted) {
      return (
        <View style={styles.center}>
          <Ionicons name="qr-code-outline" size={60} color="#F77F67" style={{ marginBottom: 15 }} />
          <Text style={{ textAlign: 'center', marginBottom: 20, color: '#444', paddingHorizontal: 20 }}>
            Camera permission is required to scan the student QR Code provided by the teacher to access the Parent Dashboard.
          </Text>
          <TouchableOpacity style={styles.permissionBtn} onPress={requestPermission}>
            <Text style={{ color: 'white', fontWeight: 'bold' }}>Grant Camera Access</Text>
          </TouchableOpacity>

          <TouchableOpacity 
            style={[styles.permissionBtn, { backgroundColor: '#FFF5F3', borderWidth: 1, borderColor: '#F77F67', marginTop: 10 }]} 
            onPress={handleUploadQRImage}
          >
            <Text style={{ color: '#F77F67', fontWeight: 'bold' }}>Upload from Gallery</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <SafeAreaView style={styles.container}>
        <View style={StyleSheet.absoluteFill}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            onBarcodeScanned={handleBarcodeScanned}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          />
          <View style={styles.overlayScanner}>
            <View style={styles.scanNoticeCard}>
              <Text style={styles.scanNoticeTitle}>🔑 Parent Portal Access Gate</Text>
              <Text style={styles.scanNoticeSub}>
                Scan the QR Code on the Teacher&apos;s device or upload a QR image from the gallery to sync the full progress report.
              </Text>
              <TouchableOpacity style={styles.overlayUploadBtn} onPress={handleUploadQRImage}>
                <Ionicons name="image-outline" size={18} color="white" />
                <Text style={styles.overlayUploadText}>Upload QR Image</Text>
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              {savedProgress && (
                <TouchableOpacity style={styles.cancelScanBtn} onPress={() => setIsScanning(false)}>
                  <Text style={{ color: 'white', fontWeight: 'bold' }}>Dashboard</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity style={styles.logoutScanBtn} onPress={handleLogoutToUserSelection}>
                <Ionicons name="log-out-outline" size={18} color="white" />
                <Text style={{ color: 'white', fontWeight: 'bold', marginLeft: 4 }}>Log Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // When no QR sync yet, fall back to a local "home practice" profile so the
  // dashboard still renders and the child can practice freely.
  const practicedLetters = [...new Set(homePractice.map((r) => r.letter).filter(Boolean))];

  const parentTips = lang === 'ph'
    ? [
        'Hawakan ang kamay ng bata habang nagsusulat para masanay sa galaw.',
        'Purihin ang bata kahit maliit na pag-unlad — nakakatulong sa kumpiyansa.',
        'Magsanay ng 5 minuto lang araw-araw — mas epektibo kaysa matagal na isang beses.',
        'Gamitin ang mga salitang "pababa", "pakanan", "pakaliwa" habang nagsusulat.',
        'I-celebrate ang bawat natapos na letra — sticker ang gantimpala!',
      ]
    : [
        'Hold your child\'s hand while tracing to build muscle memory.',
        'Praise small progress — it builds confidence.',
        '5 minutes a day is more effective than one long session.',
        'Use words like "down", "right", "left" while tracing.',
        'Celebrate every finished letter — stickers are the reward!',
      ];
  const tipIndex = new Date().getDate() % parentTips.length;
  const dailyTip = parentTips[tipIndex];

  // Daily goal: practice 3 distinct letters today.
  const dailyGoal = 3;
  const dailyProgress = Math.min(practicedLetters.length, dailyGoal);

  // Recommended next letter: least-practiced / lowest best-accuracy letter.
  const recommendedLetter = (() => {
    if (ALL_CHARACTERS.length === 0) return 'A';
    let best = ALL_CHARACTERS[0];
    let bestScore = Infinity;
    ALL_CHARACTERS.forEach((char) => {
      const sessions = homePractice.filter((r) => r.letter === char);
      const count = sessions.length;
      const bestAcc = sessions.length
        ? Math.max(...sessions.map((r) => parseInt(String(r.accuracy || '0').replace(/[^0-9]/g, ''), 10)))
        : 0;
      // Lower count / lower accuracy = higher priority (lower score).
      const score = count * 100 + bestAcc;
      if (score < bestScore) {
        bestScore = score;
        best = char;
      }
    });
    return best;
  })();
  const avgAcc = homePractice.length
    ? Math.round(homePractice.reduce((s, r) => s + parseInt(String(r.accuracy || '0').replace(/[^0-9]/g, ''), 10), 0) / homePractice.length)
    : 0;
  const homeStars = homePractice.reduce((s, r) => {
    const a = parseInt(String(r.accuracy || '0').replace(/[^0-9]/g, ''), 10);
    return s + (a >= 85 ? 3 : a >= 70 ? 2 : a >= 50 ? 1 : 0);
  }, 0);

  const effectiveProgress: ChildProgressReport = savedProgress ?? {
    nickname: 'Learner',
    avatar: 'tiger',
    accuracy: homePractice.length ? `${avgAcc}%` : '—',
    duration: '—',
    starsEarned: homeStars,
    unlockedStickers: practicedLetters,
    charBreakdown: {},
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    school: 'Home Practice',
  };

  const openPractice = (character: string, sequence?: string, index = 0, stars = 0) => {
    router.push({
      pathname: '/parent-dashboard/sandbox' as any,
      params: {
        studentName: savedProgress?.nickname ?? 'Learner',
        activeAvatar: savedProgress?.avatar ?? 'tiger',
        selectedChar: character,
        practiceChars: sequence ?? '',
        practiceIndex: String(index),
        earnedStars: String(stars),
      },
    });
  };

  const startGuidedSet = () => {
    if (ALL_CHARACTERS.length === 0) return;
    openPractice(ALL_CHARACTERS[0], ALL_CHARACTERS.join(''), 0, 0);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        
        {/* HEADER WITH LOGOUT */}
        <View style={styles.header}>
          <View>
            <Text style={styles.subtitle}>PARENTS ECOSYSTEM</Text>
            <Text style={styles.title}>Progress Report</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={styles.rescanHeaderBtn} onPress={() => setIsScanning(true)}>
              <Ionicons name="qr-code-outline" size={16} color="#F77F67" />
              <Text style={styles.rescanHeaderText}>{savedProgress ? 'Resync' : 'Sync with teacher'}</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.logoutHeaderBtn} onPress={handleLogoutToUserSelection}>
              <Ionicons name="log-out-outline" size={16} color="#EF4444" />
              <Text style={styles.logoutHeaderText}>Log Out</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* WELCOME / NO-SYNC CARD (shown until a teacher QR is scanned) */}
        {!savedProgress && (
          <View style={[styles.activeChildCard, { backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FED7AA' }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
              <Ionicons name="home-outline" size={22} color="#F77F67" style={{ marginRight: 8 }} />
              <Text style={[styles.cardTag, { color: '#F77F67' }]}>HOME PRACTICE</Text>
            </View>
            <Text style={[styles.childName, { color: '#7C2D12' }]}>Practice anytime, anywhere</Text>
            <Text style={[styles.childSchool, { color: '#9A3412' }]}>
              Pick a letter below to start tracing. To see your child&apos;s school progress, tap &quot;Sync with teacher&quot; and scan the QR code from the teacher&apos;s device.
            </Text>
          </View>
        )}

        {/* ACTIVE CHILD CARD */}
        {savedProgress && (
        <View style={styles.activeChildCard}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={styles.cardTag}>OFFICIAL SCHOOL REPORT</Text>
            <Text style={{ color: '#9CA3AF', fontSize: normalize(8) }}>{effectiveProgress.timestamp}</Text>
          </View>
 
          <View style={styles.childMetaRow}>
            <Text style={styles.childEmoji}>
              {getAvatarEmoji(effectiveProgress.avatar)}
            </Text>
            <View>
              <Text style={styles.childName}>{effectiveProgress.nickname}</Text>
              <Text style={styles.childSchool}>{effectiveProgress.school}</Text>
            </View>
          </View>

          <TouchableOpacity 
            style={styles.practiceBtn} 
            onPress={() => router.push({
              pathname: '/parent-dashboard/sandbox' as any,
              params: { 
                studentName: effectiveProgress.nickname,
                activeAvatar: effectiveProgress.avatar,
                selectedChar: 'A'
              }
            })}
          >
            <MaterialCommunityIcons name="play-circle" size={24} color="#141414" />
            <Text style={styles.practiceBtnText}>{`Start Practice Session for ${effectiveProgress.nickname}`}</Text>
          </TouchableOpacity>
        </View>
        )}

        {/* RECOMMENDED NEXT LETTER */}
        <View style={styles.recommendedCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
            <Ionicons name="bulb-outline" size={18} color="#F59E0B" style={{ marginRight: 6 }} />
            <Text style={styles.recommendedTitle}>{lang === 'ph' ? 'Mungkahing susunod' : 'Recommended next'}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
              <View style={styles.recommendedBadge}>
                <Text style={styles.recommendedBadgeText}>{recommendedLetter}</Text>
              </View>
              <Text style={styles.recommendedSub} numberOfLines={2}>
                {lang === 'ph'
                  ? `Magsanay ng ${recommendedLetter} para masanay.`
                  : `Practice ${recommendedLetter} to build confidence.`}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.recommendedBtn}
              onPress={() => openPractice(recommendedLetter)}
            >
              <Text style={styles.recommendedBtnText}>{lang === 'ph' ? 'Simulan' : 'Start'}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* DAILY GOAL */}
        <View style={styles.goalCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="flag-outline" size={18} color="#10B981" style={{ marginRight: 6 }} />
              <Text style={styles.goalTitle}>{lang === 'ph' ? 'Layunin' : 'Goal'}</Text>
            </View>
            <Text style={styles.goalCount}>{`${dailyProgress}/${dailyGoal}`}</Text>
          </View>
          <View style={styles.goalBarBg}>
            <View style={[styles.goalBarFill, { width: `${(dailyProgress / dailyGoal) * 100}%` }]} />
          </View>
          <Text style={styles.goalSub}>
            {lang === 'ph'
              ? `Magsanay ng ${dailyGoal} magkaibang letra para makumpleto.`
              : `Practice ${dailyGoal} different letters to complete.`}
          </Text>
        </View>

        {/* PARENT TIP */}
        <View style={styles.tipCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
            <Ionicons name="heart-outline" size={16} color="#EC4899" style={{ marginRight: 6 }} />
            <Text style={styles.tipTitle}>{lang === 'ph' ? 'Payo para sa magulang' : 'Parent tip'}</Text>
          </View>
          <Text style={styles.tipText}>{dailyTip}</Text>
        </View>

        {/* PRACTICE HUB — free practice + guided set */}
        <View style={styles.practiceHub}>
          <View style={styles.practiceHubHeader}>
            <View>
              <Text style={styles.practiceHubTitle}>Practice Hub</Text>
              <Text style={styles.practiceHubSub}>
                {`Let ${effectiveProgress.nickname} trace any character`}
              </Text>
            </View>
            <TouchableOpacity style={styles.guidedBtn} onPress={startGuidedSet}>
              <Ionicons name="play" size={14} color="white" />
              <Text style={styles.guidedBtnText}>Practice all</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.practiceGrid}>
            {ALL_CHARACTERS.map((character) => {
              const sessions = homePractice.filter((r) => r.letter === character);
              const best = sessions.length
                ? Math.max(...sessions.map((r) => parseInt(String(r.accuracy || '0').replace(/[^0-9]/g, ''), 10)))
                : 0;
              const masteryBorder =
                best >= 85 ? '#10B981' : best >= 70 ? '#F59E0B' : best > 0 ? '#EF4444' : '#FED7AA';
              const masteryBg =
                best >= 85 ? '#ECFDF5' : best >= 70 ? '#FFFBEB' : best > 0 ? '#FEF2F2' : '#FFF7ED';
              return (
                <TouchableOpacity
                  key={character}
                  style={[
                    styles.practiceTile,
                    { backgroundColor: masteryBg, borderColor: masteryBorder },
                    /^[0-9]$/.test(character) && styles.practiceTileNumber,
                  ]}
                  onPress={() => openPractice(character)}
                >
                  <Text style={styles.practiceTileText}>{character}</Text>
                  {best > 0 && (
                    <Text style={styles.practiceTileBadge}>{best}%</Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* METRICS GRID */}
        <View style={styles.metricsGrid}>
          <View style={[styles.metricCard, { backgroundColor: '#ECFDF5' }]}>
            <MaterialCommunityIcons name="target" size={22} color="#10B981" />
            <Text style={styles.metricValue}>{effectiveProgress.accuracy}</Text>
            <Text style={styles.metricLabel}>Accuracy Rate</Text>
          </View>

          <View style={[styles.metricCard, { backgroundColor: '#EFF6FF' }]}>
            <Ionicons name="time" size={22} color="#3B82F6" />
            <Text style={styles.metricValue}>{effectiveProgress.duration}</Text>
            <Text style={styles.metricLabel}>Practice Duration</Text>
          </View>
        </View>

        {/* REWARDS & STICKERS */}
        <View style={styles.rewardCard}>
          <View style={styles.rewardRow}>
            <View style={styles.rewardItem}>
              <Ionicons name="star" size={24} color="#F59E0B" />
              <View style={{ marginLeft: 8 }}>
                <Text style={styles.rewardCount}>{effectiveProgress.starsEarned}</Text>
                <Text style={styles.rewardLabel}>Stars Earned</Text>
              </View>
            </View>

            <View style={styles.rewardDivider} />

            <View style={styles.rewardItem}>
              <MaterialCommunityIcons name="sticker-emoji" size={24} color="#8B5CF6" />
              <View style={{ marginLeft: 8 }}>
                <Text style={styles.rewardCount}>{effectiveProgress.unlockedStickers.length}</Text>
                <Text style={styles.rewardLabel}>Stickers Unlocked</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity
            style={styles.stickerBookBtn}
            onPress={() => router.push('/parent-dashboard/sticker-book' as any)}
            activeOpacity={0.8}
          >
            <Ionicons name="albums-outline" size={16} color="#7C3AED" />
            <Text style={styles.stickerBookBtnText}>
              {lang === 'ph' ? 'Tingnan ang Sticker Album' : 'View Sticker Album'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color="#7C3AED" />
          </TouchableOpacity>
        </View>

        {/* PER LETTER BREAKDOWN (QR sync) */}
        {savedProgress && savedProgress.charBreakdown && Object.keys(savedProgress.charBreakdown).length > 0 && (
          <View style={styles.historySection}>
            <Text style={styles.sectionTitle}>{`Letter Performance for ${savedProgress.nickname}`}</Text>
            {Object.entries(savedProgress.charBreakdown).map(([char, data], idx) => (
              <View key={idx} style={styles.historyRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={styles.charBoxPlayed}>
                    <Text style={{ color: 'white', fontWeight: 'bold' }}>{char}</Text>
                  </View>
                  <View style={{ marginLeft: 10 }}>
                    <Text style={styles.historyDate}>{`Letter ${char}`}</Text>
                    <Text style={styles.historyMeta}>{`Accuracy: ${data.accuracy}`}</Text>
                  </View>
                </View>
                <View style={styles.badgeDone}>
                  <Text style={styles.badgeTextDone}>COMPLETED</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* HOME PRACTICE SUMMARY (no QR required) */}
        {homePractice.length > 0 && (
          <View style={styles.historySection}>
            <Text style={styles.sectionTitle}>Home Practice Progress</Text>
            <Text style={{ fontSize: normalize(10), color: '#6B7280', marginBottom: 10 }}>
              {`${homePractice.length} session${homePractice.length === 1 ? '' : 's'} · ${practicedLetters.length} letter${practicedLetters.length === 1 ? '' : 's'} practiced`}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {ALL_CHARACTERS.map((char) => {
                const sessions = homePractice.filter((r) => r.letter === char);
                const best = sessions.length
                  ? Math.max(...sessions.map((r) => parseInt(String(r.accuracy || '0').replace(/[^0-9]/g, ''), 10)))
                  : 0;
                const color = best >= 85 ? '#10B981' : best >= 70 ? '#F59E0B' : best > 0 ? '#EF4444' : '#E5E7EB';
                return (
                  <View
                    key={char}
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      backgroundColor: color,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: 'white', fontWeight: '900', fontSize: normalize(12) }}>{char}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* SETTINGS */}
        <View style={styles.settingsCard}>
          <Text style={styles.settingsTitle}>{lang === 'ph' ? 'Mga Setting' : 'Settings'}</Text>

          <TouchableOpacity style={styles.settingRow} onPress={() => setLang(lang === 'ph' ? 'en' : 'ph')}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="language-outline" size={18} color="#333" style={{ marginRight: 8 }} />
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>{lang === 'ph' ? 'Wika' : 'Language'}</Text>
            </View>
            <Text style={{ fontWeight: '900', color: '#F77F67', fontSize: normalize(12) }}>{lang === 'ph' ? 'FILIPINO' : 'ENGLISH'}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.settingRow}
            onPress={async () => setHapticLevel(await cycleHapticsLevel())}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="notifications-outline" size={18} color="#333" style={{ marginRight: 8 }} />
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>{lang === 'ph' ? 'Lakas ng Haptic' : 'Haptic Strength'}</Text>
            </View>
            <Text style={{ fontWeight: '900', color: hapticLevel === 'off' ? '#9CA3AF' : '#16A34A', fontSize: normalize(12) }}>
              {hapticLevel === 'off' ? 'OFF' : hapticLevel === 'weak' ? 'LIGHT' : 'STRONG'}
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
              <Text style={{ fontWeight: 'bold', fontSize: normalize(12) }}>{lang === 'ph' ? 'Animation ng Letra' : 'Letter Animation'}</Text>
            </View>
            <Text style={{ fontWeight: '900', color: motionEnabled ? '#16A34A' : '#9CA3AF', fontSize: normalize(12) }}>
              {motionEnabled ? 'ON' : 'OFF'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* MAIN BOTTOM LOGOUT BUTTON */}
        <TouchableOpacity style={styles.bottomLogoutBtn} onPress={handleLogoutToUserSelection}>
          <Ionicons name="log-out-outline" size={20} color="#EF4444" />
          <Text style={styles.bottomLogoutText}>Exit Parent Portal</Text>
        </TouchableOpacity>

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cream },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  scrollContent: { padding: 20, paddingBottom: 50 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  subtitle: { fontSize: normalize(9), color: '#9CA3AF', fontWeight: 'bold' },
  title: { fontSize: normalize(15), fontWeight: '900', color: '#333', marginTop: 2 },
  rescanHeaderBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: '#F77F67' },
  rescanHeaderText: { color: '#F77F67', fontSize: normalize(9), fontWeight: 'bold', marginLeft: 4 },
  
  logoutHeaderBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEE2E2', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: '#FCA5A5' },
  logoutHeaderText: { color: '#EF4444', fontSize: normalize(9), fontWeight: 'bold', marginLeft: 4 },
  
  overlayScanner: { position: 'absolute', bottom: 40, left: 20, right: 20, alignItems: 'center' },
  scanNoticeCard: { backgroundColor: 'rgba(20, 20, 20, 0.9)', padding: 18, borderRadius: 20, width: '100%', marginBottom: 15, alignItems: 'center' },
  scanNoticeTitle: { color: '#4ADE80', fontWeight: 'bold', fontSize: normalize(12), textAlign: 'center', marginBottom: 6 },
  scanNoticeSub: { color: '#E5E7EB', fontSize: normalize(10), textAlign: 'center', lineHeight: 16, marginBottom: 12 },
  overlayUploadBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F77F67', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  overlayUploadText: { color: 'white', fontSize: normalize(10), fontWeight: 'bold', marginLeft: 6 },
  cancelScanBtn: { backgroundColor: '#374151', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 15 },
  logoutScanBtn: { backgroundColor: '#EF4444', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 15, flexDirection: 'row', alignItems: 'center' },

  permissionBtn: { backgroundColor: '#F77F67', padding: 14, borderRadius: 12 },

  activeChildCard: { backgroundColor: '#141414', borderRadius: 25, padding: 20, marginBottom: 15 },
  cardTag: { color: '#4ADE80', fontSize: normalize(8), fontWeight: 'bold', letterSpacing: 1 },
  childMetaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12, marginBottom: 20 },
  childEmoji: { fontSize: normalize(32), marginRight: 15 },
  childName: { color: 'white', fontSize: normalize(16), fontWeight: 'bold' },
  childSchool: { color: '#9CA3AF', fontSize: normalize(10) },
  practiceBtn: { flexDirection: 'row', backgroundColor: '#4ADE80', padding: 15, borderRadius: 15, justifyContent: 'center', alignItems: 'center' },
  practiceBtnText: { color: '#141414', fontWeight: 'bold', fontSize: normalize(12), marginLeft: 8 },
  practiceHub: { backgroundColor: 'white', borderRadius: 22, padding: 16, marginTop: 16, elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6 },
  practiceHubHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  practiceHubTitle: { fontSize: normalize(15), fontWeight: '900', color: '#1F2937' },
  practiceHubSub: { fontSize: normalize(10), color: '#9CA3AF', marginTop: 2 },
  guidedBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#F77F67', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16 },
  guidedBtnText: { color: 'white', fontWeight: '900', fontSize: normalize(10) },
  practiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  practiceTile: { width: (SCREEN_WIDTH - 76) / 6, aspectRatio: 0.9, borderRadius: 12, backgroundColor: '#FFF7ED', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#FED7AA' },
  practiceTileNumber: { backgroundColor: '#E0F2FE', borderColor: '#BAE6FD' },
  practiceTileText: { fontSize: normalize(18), fontWeight: '900', color: '#7C2D12' },
  practiceTileBadge: { position: 'absolute', bottom: 2, fontSize: normalize(7), fontWeight: '700', color: '#6B7280' },
  
  metricsGrid: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 15 },
  metricCard: { width: '48%', borderRadius: 20, padding: 15, alignItems: 'center', elevation: 1 },
  metricValue: { fontSize: normalize(16), fontWeight: '900', color: '#1F2937', marginVertical: 4 },
  metricLabel: { fontSize: normalize(9), fontWeight: '700', color: '#6B7280' },

  rewardCard: { backgroundColor: '#FFF', borderRadius: 20, padding: 16, marginBottom: 15, borderWidth: 1, borderColor: '#FDE68A' },
  rewardRow: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center' },
  rewardItem: { flexDirection: 'row', alignItems: 'center' },
  rewardCount: { fontSize: normalize(14), fontWeight: '900', color: '#1F2937' },
  rewardLabel: { fontSize: normalize(9), fontWeight: '700', color: '#78716C' },
  rewardDivider: { width: 1, height: 30, backgroundColor: '#FDE68A' },
  stickerBookBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: '#F5F3FF', borderWidth: 1, borderColor: '#DDD6FE' },
  stickerBookBtnText: { fontSize: normalize(11), fontWeight: '700', color: '#7C3AED' },

  historySection: { backgroundColor: 'white', borderRadius: 25, padding: 20, marginBottom: 15 },
  sectionTitle: { fontSize: normalize(12), fontWeight: '900', color: '#333', marginBottom: 12 },
  historyRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  charBoxPlayed: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F77F67', justifyContent: 'center', alignItems: 'center' },
  historyDate: { fontWeight: 'bold', fontSize: normalize(11), color: '#333' },
  historyMeta: { fontSize: normalize(9), color: '#666', marginTop: 2 },
  badgeDone: { backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  badgeTextDone: { color: '#16A34A', fontSize: normalize(8), fontWeight: '900' },

  settingsCard: { backgroundColor: 'white', borderRadius: 20, padding: 16, marginBottom: 15, elevation: 1, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 4 },

  recommendedCard: { backgroundColor: '#FFFBEB', borderRadius: 20, padding: 16, marginBottom: 15, borderWidth: 1, borderColor: '#FDE68A' },
  recommendedTitle: { fontSize: normalize(12), fontWeight: '900', color: '#92400E' },
  recommendedBadge: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#F59E0B', alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  recommendedBadgeText: { color: 'white', fontWeight: '900', fontSize: normalize(20) },
  recommendedSub: { fontSize: normalize(10), color: '#78350F', flex: 1, marginLeft: 10, flexWrap: 'wrap' },
  recommendedBtn: { backgroundColor: '#F59E0B', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, flexShrink: 0 },
  recommendedBtnText: { color: 'white', fontWeight: '900', fontSize: normalize(10) },

  goalCard: { backgroundColor: 'white', borderRadius: 20, padding: 16, marginBottom: 15, elevation: 1, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 4 },
  goalTitle: { fontSize: normalize(12), fontWeight: '900', color: '#1F2937' },
  goalCount: { fontSize: normalize(12), fontWeight: '900', color: '#10B981' },
  goalBarBg: { height: 8, backgroundColor: '#E5E7EB', borderRadius: 4, overflow: 'hidden', marginBottom: 6 },
  goalBarFill: { height: '100%', backgroundColor: '#10B981', borderRadius: 4 },
  goalSub: { fontSize: normalize(9), color: '#6B7280' },

  tipCard: { backgroundColor: '#FDF2F8', borderRadius: 20, padding: 16, marginBottom: 15, borderWidth: 1, borderColor: '#FBCFE8' },
  tipTitle: { fontSize: normalize(11), fontWeight: '900', color: '#9D174D' },
  tipText: { fontSize: normalize(10), color: '#831843', lineHeight: 16 },
  settingsTitle: { fontSize: normalize(12), fontWeight: '900', color: '#1F2937', marginBottom: 10 },
  settingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },

  bottomLogoutBtn: { 
    flexDirection: 'row', 
    backgroundColor: '#FFF', 
    borderWidth: 1.5, 
    borderColor: '#FCA5A5', 
    borderRadius: 16, 
    paddingVertical: 14, 
    justifyContent: 'center', 
    alignItems: 'center',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1
  },
  bottomLogoutText: { 
    color: '#EF4444', 
    fontWeight: 'bold', 
    fontSize: normalize(11), 
    marginLeft: 8 
  }
});