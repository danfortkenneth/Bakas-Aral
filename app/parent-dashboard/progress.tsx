import React, { useEffect, useMemo, useState } from 'react';
import { COLORS } from '../../lib/theme';
import { StyleSheet, Text, View, ScrollView, SafeAreaView, Dimensions, PixelRatio, ActivityIndicator, RefreshControl, TouchableOpacity } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useLanguage } from '../_layout';
import { db, auth } from '../../lib/firebase';
import { collection, query, where, onSnapshot, doc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { scaleFor } from '../../lib/responsive';
import { ALL_CHARACTERS } from '../../constants/characterLibrary';
import { TRACEABLE_LETTERS, TRACEABLE_NUMBERS } from '../../constants/traceableData';
import { loadStickers } from '../../lib/stickers';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const scale = scaleFor(SCREEN_WIDTH);
const normalize = (size: number) => Math.round(PixelRatio.roundToNearestPixel(size * scale));

interface CharacterStats {
  [key: string]: { accuracy: number; count: number; };
}

interface DayActivity {
  dayLabel: string;
  count: number;
}

const AVAILABLE_ITEMS = ALL_CHARACTERS;
const ALL = [...TRACEABLE_LETTERS, ...TRACEABLE_NUMBERS];

export default function ProgressScreen() {
  const { lang } = useLanguage();
  const router = useRouter();
  const dayNames = useMemo(
    () => lang === 'ph'
      ? ['Lin', 'Lun', 'Mar', 'Miy', 'Huw', 'Biy', 'Sab']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    [lang]
  );

  const [activeStudentId, setActiveStudentId] = useState<string | null>(null);
  const [activeStudentAvatar, setActiveStudentAvatar] = useState<string | null>(null);

  const avatarEmoji = (avatar: string | null) => {
    const map: Record<string, string> = {
      tiger: '🐯', lion: '🦁', bear: '🐻', rabbit: '🐰', panda: '🐼',
      fox: '🦊', koala: '🐨', monkey: '🐵', cat: '🐱', dog: '🐶',
      pig: '🐷', mouse: '🐭',
    };
    return avatar ? (map[avatar.toLowerCase()] || '👶') : null;
  };
  const [activeStudentName, setActiveStudentName] = useState<string>('---');
  const [avgAccuracy, setAvgAccuracy] = useState<number>(0);
  const [thisWeekAccuracy, setThisWeekAccuracy] = useState<number | null>(null);
  const [prevWeekAccuracy, setPrevWeekAccuracy] = useState<number | null>(null);
  const [totalSessions, setTotalSessions] = useState<number>(0);
  const [totalStars, setTotalStars] = useState<number>(0);
  const [totalDurationSeconds, setTotalDurationSeconds] = useState<number>(0);
  const [weeklyData, setWeeklyData] = useState<DayActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [charStats, setCharStats] = useState<CharacterStats>({});
  const [stickers, setStickers] = useState<string[]>([]);
  const [teacherUid, setTeacherUid] = useState<string | null>(null);

  useEffect(() => {
    let unsubscribeTeacher: () => void = () => {};
    let unsubscribeSessions: () => void = () => {};

    const listenToStudentProgress = (studentId: string) => {
      const sessionsQuery = query(collection(db, "sessions"), where("userId", "==", studentId));

      return onSnapshot(sessionsQuery, (querySnapshot) => {
        let totalAcc = 0;
        let count = 0;
        let stars = 0;
        let durationSum = 0;
        const tempCharStats: CharacterStats = {};
        const dayCounts: { [key: number]: number } = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };

        const now = new Date();
        const msPerDay = 24 * 60 * 60 * 1000;
        const thisWeekStart = new Date(now.getTime() - 7 * msPerDay);
        const prevWeekStart = new Date(now.getTime() - 14 * msPerDay);
        let thisWeekAcc = 0, thisWeekCount = 0;
        let prevWeekAcc = 0, prevWeekCount = 0;

        querySnapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const char = data.letterOrNumber;
          const acc = data.accuracy;
          const dur = data.durationSeconds || data.duration || 0;
          const timestamp = data.createdAt?.toDate ? data.createdAt.toDate() : new Date();

          if (typeof acc === 'number') {
            totalAcc += acc;
            count++;
            
            // Bituin / Stars computation
            if (acc >= 85) stars += 3;
            else if (acc >= 70) stars += 2;
            else if (acc >= 50) stars += 1;

            // Duration accumulation (in seconds)
            if (typeof dur === 'number') {
              durationSum += dur;
            } else if (typeof dur === 'string') {
              const parsedDur = parseInt(dur.replace(/[^0-9]/g, ''), 10);
              if (!isNaN(parsedDur)) durationSum += parsedDur;
            }

            // Day of week
            const dayOfWeek = timestamp.getDay();
            dayCounts[dayOfWeek] = (dayCounts[dayOfWeek] || 0) + 1;

            // Trend buckets
            if (timestamp >= thisWeekStart) {
              thisWeekAcc += acc;
              thisWeekCount++;
            } else if (timestamp >= prevWeekStart) {
              prevWeekAcc += acc;
              prevWeekCount++;
            }

            if (char) {
              if (!tempCharStats[char]) {
                tempCharStats[char] = { totalAcc: acc, count: 1 } as any;
              } else {
                (tempCharStats[char] as any).totalAcc += acc;
                tempCharStats[char].count += 1;
              }
            }
          }
        });

        const finalizedStats: CharacterStats = {};
        Object.keys(tempCharStats).forEach((key) => {
          const item = tempCharStats[key] as any;
          finalizedStats[key] = {
            accuracy: Math.round(item.totalAcc / item.count),
            count: item.count
          };
        });

        const formattedWeekly: DayActivity[] = dayNames.map((name, index) => ({
          dayLabel: name,
          count: dayCounts[index] || 0
        }));

        setWeeklyData(formattedWeekly);
        setCharStats(finalizedStats);
        setAvgAccuracy(count > 0 ? Math.round(totalAcc / count) : 0);
        setThisWeekAccuracy(thisWeekCount > 0 ? Math.round(thisWeekAcc / thisWeekCount) : null);
        setPrevWeekAccuracy(prevWeekCount > 0 ? Math.round(prevWeekAcc / prevWeekCount) : null);
        setTotalSessions(count);
        setTotalStars(stars);
        setTotalDurationSeconds(durationSum);
        setLoading(false);
      }, (error) => {
        console.warn("Student progress error:", error.message);
        setLoading(false);
      });
    };

    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        setTeacherUid(null);
        setActiveStudentId(null);
        setActiveStudentAvatar(null);
        setActiveStudentName(lang === 'ph' ? 'Walang napiling bata' : 'No student selected');
        setAvgAccuracy(0);
        setThisWeekAccuracy(null);
        setPrevWeekAccuracy(null);
        setTotalSessions(0);
        setTotalStars(0);
        setTotalDurationSeconds(0);
        setCharStats({});
        setWeeklyData(dayNames.map(d => ({ dayLabel: d, count: 0 })));
        setLoading(false);
        return;
      }

      setLoading(true);
      setTeacherUid(currentUser.uid);

      const teacherDocRef = doc(db, "users", currentUser.uid);
      unsubscribeTeacher = onSnapshot(teacherDocRef, (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          const currentStudentId = data.activeStudentId || null;
          
          setActiveStudentId(currentStudentId);
          setActiveStudentAvatar(data.activeStudentAvatar || null);
          setActiveStudentName(data.activeStudentName || (lang === 'ph' ? 'Walang napiling bata' : 'No student selected'));

          if (currentStudentId) {
            if (unsubscribeSessions) unsubscribeSessions();
            unsubscribeSessions = listenToStudentProgress(currentStudentId);
          } else {
            setAvgAccuracy(0);
            setThisWeekAccuracy(null);
            setPrevWeekAccuracy(null);
            setTotalSessions(0);
            setTotalStars(0);
            setTotalDurationSeconds(0);
            setCharStats({});
            setWeeklyData(dayNames.map(d => ({ dayLabel: d, count: 0 })));
            setLoading(false);
          }
        } else {
          setLoading(false);
        }
      }, (err) => {
        console.warn("Teacher document error:", err.message);
        setLoading(false);
      });
    });

    return () => {
      unsubscribeAuth();
      unsubscribeTeacher();
      unsubscribeSessions();
    };
  }, [lang, dayNames]);

  // Load device-local sticker collection (fallback)
  useEffect(() => {
    loadStickers().then(setStickers);
  }, []);

  // Real-time per-student sticker subscription (teacher side)
  useEffect(() => {
    if (!teacherUid || !activeStudentId) return;
    let unsub: (() => void) | null = null;
    (async () => {
      // Import dynamically to avoid circular issues
      const { subscribeStudentStickers } = await import('../../lib/stickers');
      unsub = subscribeStudentStickers(teacherUid, activeStudentId, (s) => setStickers(s));
    })();
    return () => { if (unsub) unsub(); };
  }, [teacherUid, activeStudentId]);

  // Helper para i-format ang segundo sa mins o hrs
  const formatDuration = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    if (mins < 60) return `${mins}m`;
    const hrs = (mins / 60).toFixed(1);
    return `${hrs}h`;
  };

  // Helper para sa Color-Coded Mastery Status
  const getMasteryBadge = (accuracy: number, hasPlayed: boolean) => {
    if (!hasPlayed) {
      return {
        label: lang === 'ph' ? 'HINDI PA NASISIMULAN' : 'NOT STARTED',
        bg: '#F3F4F6',
        color: '#6B7280'
      };
    }
    if (accuracy >= 85) {
      return {
        label: lang === 'ph' ? 'NASANAY NA' : 'MASTERED',
        bg: '#DCFCE7',
        color: '#15803D'
      };
    }
    return {
      label: lang === 'ph' ? 'NAGSASANAY' : 'PRACTICING',
      bg: '#FEF3C7',
      color: '#B45309'
    };
  };

  const maxWeeklyCount = Math.max(...weeklyData.map(d => d.count), 1);

  // Trend insight: this week vs last week accuracy
  const trendDelta = (thisWeekAccuracy !== null && prevWeekAccuracy !== null) ? thisWeekAccuracy - prevWeekAccuracy : null;

  // Most / least mastered letters
  const playedEntries = Object.entries(charStats).filter(([, s]) => s.count > 0);
  const mostMastered = playedEntries.length ? playedEntries.reduce((a, b) => (a[1].accuracy > b[1].accuracy ? a : b))[0] : null;
  const leastMastered = playedEntries.length ? playedEntries.reduce((a, b) => (a[1].accuracy < b[1].accuracy ? a : b))[0] : null;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setTimeout(() => setRefreshing(false), 800);
            }}
            tintColor="#F77F67"
          />
        }
      >
        
        {/* HEADER */}
        <View style={styles.header}>
          <View>
            <Text style={styles.subTitle}>{lang === 'ph' ? 'Ulat sa Pag-unlad' : 'Progress Report'}</Text>
            <Text style={styles.mainTitle}>{activeStudentName}</Text>
          </View>
          <View style={styles.avatar}>
            {avatarEmoji(activeStudentAvatar) ? (
              <Text style={{ fontSize: normalize(20) }}>{avatarEmoji(activeStudentAvatar)}</Text>
            ) : (
              <Text style={{ color: 'white', fontWeight: 'bold', fontSize: normalize(16) }}>
                {activeStudentName.charAt(0).toUpperCase()}
              </Text>
            )}
          </View>
        </View>

        {/* METRICS & BADGES GRID */}
        <View style={styles.statsGrid}>
          <View style={[styles.statBox, { backgroundColor: '#FEF3C7' }]}>
            <Ionicons name="star" size={20} color="#D97706" />
            <Text style={styles.statNumber}>{totalStars}</Text>
            <Text style={styles.statLabel}>{lang === 'ph' ? 'Bituin' : 'Stars'}</Text>
          </View>
          <View style={[styles.statBox, { backgroundColor: '#E0F2FE' }]}>
            <Ionicons name="time" size={20} color="#0284C7" />
            <Text style={styles.statNumber}>{formatDuration(totalDurationSeconds)}</Text>
            <Text style={styles.statLabel}>{lang === 'ph' ? 'Oras ng Sanay' : 'Practice Time'}</Text>
          </View>
          <View style={[styles.statBox, { backgroundColor: '#F3E8FF' }]}>
            <Ionicons name="pencil" size={20} color="#7E22CE" />
            <Text style={styles.statNumber}>{totalSessions}</Text>
            <Text style={styles.statLabel}>{lang === 'ph' ? 'Naisulat' : 'Traces'}</Text>
          </View>
          <View style={[styles.statBox, { backgroundColor: '#DCFCE7' }]}>
            <MaterialCommunityIcons name="target" size={20} color="#16A34A" />
            <Text style={styles.statNumber}>{avgAccuracy}%</Text>
            <Text style={styles.statLabel}>{lang === 'ph' ? 'Katumpakan' : 'Accuracy'}</Text>
          </View>
        </View>

        {/* REAL WEEKLY ACTIVITY CHART */}
        <View style={styles.chartCard}>
          <Text style={styles.sectionTitle}>
            {lang === 'ph' ? 'Aktibidad ngayong Linggo' : 'Weekly Tracing Activity'}
          </Text>
          
          {loading ? (
            <ActivityIndicator size="large" color="#F77F67" style={{ marginVertical: 30 }} />
          ) : (
            <View style={styles.barChartContainer}>
              {weeklyData.map((d, i) => {
                const heightPercent = (d.count / maxWeeklyCount) * 100;
                return (
                  <View key={i} style={styles.barColumn}>
                    <Text style={styles.barValueText}>{d.count > 0 ? d.count : ''}</Text>
                    <View style={styles.barTrack}>
                      <View style={[styles.barFill, { height: `${Math.max(heightPercent, d.count > 0 ? 12 : 4)}%` }]} />
                    </View>
                    <Text style={styles.dayLabel}>{d.dayLabel}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* INSIGHTS */}
        {(trendDelta !== null || mostMastered) && (
          <View style={styles.insightCard}>
            <View style={styles.insightRow}>
              <Ionicons name="trending-up-outline" size={18} color="#0284C7" />
              <Text style={styles.insightText}>
                {trendDelta === null
                  ? (lang === 'ph' ? 'Walang sapat na data para sa trend.' : 'Not enough data for a trend yet.')
                  : trendDelta > 0
                    ? (lang === 'ph' ? `+${trendDelta}% mas mataas ngayong linggo kaysa nakaraan.` : `+${trendDelta}% higher this week than last week.`)
                    : trendDelta < 0
                      ? (lang === 'ph' ? `${trendDelta}% mas mababa ngayong linggo.` : `${trendDelta}% lower this week.`)
                      : (lang === 'ph' ? 'Pareho ang accuracy ngayong linggo.' : 'Accuracy is steady this week.')}
              </Text>
            </View>
            {mostMastered && (
              <View style={styles.insightRow}>
                <Ionicons name="trophy-outline" size={18} color="#D97706" />
                <Text style={styles.insightText}>
                  {lang === 'ph'
                    ? `Pinakamalakas: ${mostMastered} (${mostMastered ? charStats[mostMastered].accuracy : 0}%).`
                    : `Strongest: ${mostMastered} (${charStats[mostMastered].accuracy}%).`}
                  {leastMastered && leastMastered !== mostMastered
                    ? (lang === 'ph' ? `  Pinakakailangan: ${leastMastered} (${charStats[leastMastered].accuracy}%).` : `  Needs work: ${leastMastered} (${charStats[leastMastered].accuracy}%).`)
                    : ''}
                </Text>
              </View>
            )}
          </View>
        )}

        {/* DETAILED BREAKDOWN WITH COLOR-CODED MASTERY */}
        <View style={styles.sessionList}>
          <Text style={styles.sectionTitle}>
            {lang === 'ph' ? 'Antas ng Pagkakatuto Kada Karakter' : 'Character Mastery Breakdown'}
          </Text>
          
          {loading ? (
            <ActivityIndicator size="large" color="#F77F67" style={{ marginVertical: 20 }} />
          ) : !activeStudentId ? (
            <View style={styles.emptyState}>
              <Ionicons name="person-outline" size={40} color="#D1D5DB" />
              <Text style={styles.emptyText}>{lang === 'ph' ? 'Pumili muna ng mag-aaral.' : 'Please select a student first.'}</Text>
              <Text style={styles.emptySub}>{lang === 'ph' ? 'Pumunta sa Teacher Dashboard para pumili.' : 'Go to Teacher Dashboard to select one.'}</Text>
            </View>
          ) : (
            AVAILABLE_ITEMS.map((item) => {
              const stat = charStats[item];
              const hasPlayed = !!(stat && stat.count > 0);
              const accuracy = hasPlayed ? stat.accuracy : 0;
              const badge = getMasteryBadge(accuracy, hasPlayed);

              return (
                <View key={item} style={styles.charRecordRow}>
                  <View style={styles.charLeft}>
                    <View style={[styles.charBox, hasPlayed ? styles.charBoxPlayed : styles.charBoxNew]}>
                      <Text style={[styles.charText, hasPlayed && { color: 'white' }]}>{item}</Text>
                    </View>
                    <View style={{ marginLeft: 12 }}>
                      <Text style={styles.charLabelTitle}>
                        {isNaN(item as any) 
                          ? (lang === 'ph' ? `Titik ${item}` : `Letter ${item}`) 
                          : (lang === 'ph' ? `Numero ${item}` : `Number ${item}`)}
                      </Text>
                      <Text style={styles.charSubLabel}>
                        {hasPlayed 
                          ? (lang === 'ph' ? `Naisulat: ${stat.count}x (${accuracy}% acc)` : `Traced: ${stat.count}x (${accuracy}% acc)`) 
                          : (lang === 'ph' ? 'Wala pang record' : 'No records yet')}
                      </Text>
                    </View>
                  </View>

                  <View style={[styles.badgeContainer, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.badgeText, { color: badge.color }]}>
                      {badge.label}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>

        {/* STICKER COLLECTION (device-local) */}
        <View style={styles.stickerCard}>
          <View style={styles.stickerHeader}>
            <Ionicons name="albums-outline" size={18} color="#7C3AED" />
            <Text style={styles.stickerTitle}>
              {lang === 'ph' ? 'Sticker Collection' : 'Sticker Collection'}
            </Text>
            <Text style={styles.stickerCount}>{`${stickers.length}/${ALL.length}`}</Text>
          </View>
          <TouchableOpacity
            style={styles.stickerLinkBtn}
            onPress={() => router.push('/parent-dashboard/sticker-book' as any)}
            activeOpacity={0.8}
          >
            <Ionicons name="albums-outline" size={16} color="#7C3AED" />
            <Text style={styles.stickerLinkText}>
              {lang === 'ph' ? 'Tingnan ang Sticker Album' : 'View Sticker Album'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color="#7C3AED" />
          </TouchableOpacity>
        </View>

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cream },
  scrollContent: { paddingHorizontal: '5%', paddingTop: 20, paddingBottom: 110 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  subTitle: { fontSize: normalize(11), color: '#78716C', fontWeight: '700', textTransform: 'uppercase' },
  mainTitle: { fontSize: normalize(18), fontWeight: '900', color: '#1C1917' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#F77F67', justifyContent: 'center', alignItems: 'center' },
  
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 15 },
  statBox: { width: '48%', borderRadius: 18, padding: 12, alignItems: 'center', marginBottom: 10, elevation: 1 },
  statNumber: { fontSize: normalize(15), fontWeight: '900', color: '#1C1917', marginVertical: 2 },
  statLabel: { fontSize: normalize(10), color: '#57534E', fontWeight: '700' },

  chartCard: { backgroundColor: 'white', borderRadius: 24, padding: 20, marginBottom: 15, elevation: 1 },
  sectionTitle: { fontSize: normalize(13), fontWeight: '800', color: '#292524', marginBottom: 12 },
  barChartContainer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', height: 120, paddingTop: 10 },
  barColumn: { alignItems: 'center', flex: 1 },
  barValueText: { fontSize: normalize(9), fontWeight: '700', color: '#78716C', marginBottom: 4 },
  barTrack: { height: 75, width: 14, backgroundColor: '#F5F5F4', borderRadius: 7, justifyContent: 'flex-end', overflow: 'hidden' },
  barFill: { width: '100%', backgroundColor: '#F77F67', borderRadius: 7 },
  dayLabel: { fontSize: 10, color: '#A8A29E', fontWeight: '700', marginTop: 6 },

  sessionList: { backgroundColor: 'white', borderRadius: 24, padding: 20 },
  emptyText: { textAlign: 'center', color: '#9CA3AF', marginVertical: 15 },
  emptyState: { alignItems: 'center', padding: 30, gap: 6 },
  emptySub: { fontSize: normalize(10), color: '#A8A29E', textAlign: 'center' },

  insightCard: { backgroundColor: 'white', borderRadius: 18, padding: 14, marginBottom: 15, elevation: 1, gap: 8 },
  insightRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  insightText: { flex: 1, fontSize: normalize(11), color: '#44403C', lineHeight: 16 },
  charRecordRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F5F5F4' },
  charLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  charBox: { width: 40, height: 40, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  charBoxNew: { backgroundColor: '#F3F4F6', borderWidth: 1, borderColor: '#E5E7EB' },
  charBoxPlayed: { backgroundColor: '#F77F67' },
  charText: { fontSize: normalize(16), fontWeight: '900', color: '#9CA3AF' },
  charLabelTitle: { fontWeight: 'bold', fontSize: normalize(12), color: '#292524' },
  charSubLabel: { fontSize: normalize(10), color: '#A8A29E', marginTop: 1 },
  badgeContainer: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8 },
  badgeText: { fontSize: normalize(9), fontWeight: '900' },

  stickerCard: { backgroundColor: 'white', borderRadius: 18, padding: 16, marginTop: 15, elevation: 1 },
  stickerHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  stickerTitle: { flex: 1, fontSize: normalize(13), fontWeight: '800', color: '#292524' },
  stickerCount: { fontSize: normalize(12), fontWeight: '900', color: '#7C3AED' },
  stickerLinkBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 12, backgroundColor: '#F5F3FF', borderWidth: 1, borderColor: '#DDD6FE' },
  stickerLinkText: { fontSize: normalize(11), fontWeight: '700', color: '#7C3AED' }
});