import React, { useState, useEffect } from 'react';
import { COLORS, RADIUS, SHADOW } from '../../lib/theme';
import {
  StyleSheet,
  Text,
  View,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  Alert,
  TextInput,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { useLanguage } from '../_layout';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { db, auth } from '../../lib/firebase';
import { signOut } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  setDoc,
  getDoc,
  addDoc,
  serverTimestamp,
} from 'firebase/firestore';

const { width } = Dimensions.get('window');
const isTablet = width >= 768;
const scaleFont = (size: number) => {
  const scaled = isTablet ? size * 1.15 : size * (width / 375);
  return Math.min(Math.max(scaled, size * 0.85), size * 1.3);
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AdminDashboard() {
  const router = useRouter();
  const { lang } = useLanguage();
  const [activeTab, setActiveTab] = useState<'pending' | 'approved' | 'settings'>('pending');
  const [teachers, setTeachers] = useState<any[]>([]);
  const [approvedTeachers, setApprovedTeachers] = useState<any[]>([]);
  const [loadingTeachers, setLoadingTeachers] = useState(true);
  const [secretKey, setSecretKey] = useState('BAKAS_DEV_2026');
  const [updatingKey, setUpdatingKey] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [globalStats, setGlobalStats] = useState({
    pendingTeachers: 0,
    approvedTeachers: 0,
    globalStudents: 0,
    globalAccuracy: '—',
    totalSessions: 0,
  });

  const [modalVisible, setModalVisible] = useState(false);
  const [teacherId, setTeacherId] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [creatingTeacher, setCreatingTeacher] = useState(false);

  const content = {
    en: {
      welcome: 'SYSTEM OVERVIEW',
      title: 'Central Admin Panel',
      cardPending: 'Pending',
      cardApproved: 'Approved',
      cardStudents: 'Students',
      cardAccuracy: 'Avg Accuracy',
      tabPending: 'Pending',
      tabApproved: 'Approved',
      tabSettings: 'Settings',
      tableName: 'Full Name',
      tableSchool: 'School / Campus',
      tableAction: 'Actions',
      btnApprove: 'Approve',
      btnReject: 'Reject',
      btnDeactivate: 'Deactivate',
      secTitle: 'Developer Configuration',
      secDesc: 'Rotate or replace the master authentication key for admin access.',
      lblSecret: 'CURRENT DEV SECRET KEY',
      btnUpdateKey: 'Save Changes',
      noPending: 'No pending teacher applications.',
      noApproved: 'No approved teachers yet.',
      noSearch: 'No results found.',
      toastSuccessApprove: 'Teacher verified successfully!',
      toastSuccessReject: 'Teacher account removed.',
      toastSuccessDeactivate: 'Teacher deactivated.',
      logoutTitle: 'Logout',
      logoutMsg: 'Are you sure you want to log out from the admin panel?',
      btnCancel: 'Cancel',
      btnYes: 'Yes',
      btnAddTeacher: 'Add Teacher',
      searchPlaceholder: 'Search by name, email, or school...',
      statSessions: 'Sessions',
    },
    ph: {
      welcome: 'PANGKALAHATANG TINGIN',
      title: 'Central Admin Panel',
      cardPending: 'Nakabinbin',
      cardApproved: 'Naaprubahan',
      cardStudents: 'Mga Bata',
      cardAccuracy: 'Avg Accuracy',
      tabPending: 'Nakabinbin',
      tabApproved: 'Naaprubahan',
      tabSettings: 'Settings',
      tableName: 'Buong Pangalan',
      tableSchool: 'Paaralan / Campus',
      tableAction: 'Aksyon',
      btnApprove: 'Ipasa',
      btnReject: 'Tanggihan',
      btnDeactivate: 'I-deactivate',
      secTitle: 'Configuration ng Developer',
      secDesc: 'Palitan o i-rotate ang master key na ginagamit para sa admin authentication.',
      lblSecret: 'KASALUKUYANG DEV SECRET KEY',
      btnUpdateKey: 'I-save ang Bagong Key',
      noPending: 'Walang nakabinbing aplikasyon mula sa mga guro.',
      noApproved: 'Wala pang naaprubang guro.',
      noSearch: 'Walang nahanap na resulta.',
      toastSuccessApprove: 'Ganap nang beripikado ang guro!',
      toastSuccessReject: 'Tinanggal ang account ng guro.',
      toastSuccessDeactivate: 'Na-deactivate ang guro.',
      logoutTitle: 'Mag-logout',
      logoutMsg: 'Sigurado ka bang nais mong umalis sa admin panel?',
      btnCancel: 'Hindi',
      btnYes: 'Oo',
      btnAddTeacher: 'Magdagdag ng Guro',
      searchPlaceholder: 'Maghanap ng pangalan, email, o paaralan...',
      statSessions: 'Sessions',
    },
  };

  const t = content[lang as keyof typeof content] || content['en'];

  // --- Admin auth gate ---
  useEffect(() => {
    const unsub = auth.onAuthStateChanged(async (user) => {
      if (!user) {
        router.replace('/login' as any);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const role = snap.exists() ? snap.data().role : null;
        if (role !== 'admin') {
          await signOut(auth);
          router.replace('/login' as any);
        }
      } catch {
        await signOut(auth);
        router.replace('/login' as any);
      }
    });
    return () => unsub();
  }, [router]);

  // --- Load persisted secret key ---
  useEffect(() => {
    AsyncStorage.getItem('@admin_secret_key').then((v) => {
      if (v) setSecretKey(v);
    });
  }, []);

  // --- Real-time: teachers (pending + approved) ---
  useEffect(() => {
    const q = query(collection(db, 'users'), where('role', '==', 'teacher'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const pending: any[] = [];
        const approved: any[] = [];
        snapshot.forEach((docSnap) => {
          const data: any = { id: docSnap.id, ...docSnap.data() };
          const status = String(data.status || '').toLowerCase();
          if (status === 'approved') approved.push(data);
          else pending.push(data);
        });
        setTeachers(pending);
        setApprovedTeachers(approved);
        setGlobalStats((prev) => ({
          ...prev,
          pendingTeachers: pending.length,
          approvedTeachers: approved.length,
        }));
        setLoadingTeachers(false);
      },
      (error) => {
        console.error('Firestore error inside Admin Panel:', error.message);
        setLoadingTeachers(false);
      }
    );
    return () => unsubscribe();
  }, []);

  // --- Real-time: global students + accuracy from sessions ---
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'sessions'), (snapshot) => {
      const studentIds = new Set<string>();
      let accSum = 0;
      let accCount = 0;
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data.userId) studentIds.add(String(data.userId));
        if (typeof data.accuracy === 'number') {
          accSum += data.accuracy;
          accCount++;
        }
      });
      setGlobalStats((prev) => ({
        ...prev,
        globalStudents: studentIds.size,
        globalAccuracy: accCount > 0 ? `${(accSum / accCount).toFixed(1)}%` : '—',
        totalSessions: snapshot.size,
      }));
    });
    return () => unsub();
  }, []);

  // --- Audit log helper ---
  const writeAudit = async (action: string, target: string, detail?: string) => {
    try {
      await addDoc(collection(db, 'admin_audit'), {
        action,
        target,
        detail: detail || '',
        adminUid: auth.currentUser?.uid || 'unknown',
        adminEmail: auth.currentUser?.email || 'unknown',
        createdAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn('Audit write failed:', e);
    }
  };

  const handleAddTeacher = async () => {
    if (!teacherId.trim() || !newFullName.trim() || !newEmail.trim()) {
      Alert.alert('Error', lang === 'ph' ? 'Paki-sagutan ang ID Number, Pangalan, at Email!' : 'Please fill out ID Number, Full Name, and Email!');
      return;
    }
    if (!EMAIL_RE.test(newEmail.trim())) {
      Alert.alert('Error', lang === 'ph' ? 'Maling format ng email.' : 'Invalid email format.');
      return;
    }
    setCreatingTeacher(true);
    try {
      const docRef = doc(db, 'allowed_teachers', teacherId.trim().toUpperCase());
      const existing = await getDoc(docRef);
      if (existing.exists()) {
        Alert.alert('Error', lang === 'ph' ? 'Mayroon nang teacher ID na ito.' : 'This teacher ID already exists.');
        setCreatingTeacher(false);
        return;
      }
      await setDoc(docRef, {
        fullName: newFullName.trim(),
        email: newEmail.trim().toLowerCase(),
        isRegistered: false,
      });
      setCreatingTeacher(false);
      setModalVisible(false);
      setTeacherId('');
      setNewFullName('');
      setNewEmail('');
      await writeAudit('add_allowed_teacher', teacherId.trim().toUpperCase(), newFullName.trim());
      Alert.alert(lang === 'ph' ? 'Tagumpay!' : 'Success!', lang === 'ph' ? `Naidagdag na si ${newFullName} sa allowed_teachers collection.` : `Added ${newFullName} to allowed_teachers collection.`);
    } catch (error: any) {
      setCreatingTeacher(false);
      Alert.alert('Error', error.message);
    }
  };

  const handleLogout = () => {
    Alert.alert(t.logoutTitle, t.logoutMsg, [
      { text: t.btnCancel, style: 'cancel' },
      {
        text: t.btnYes,
        style: 'destructive',
        onPress: async () => {
          try {
            await signOut(auth);
            router.replace('/login' as any);
          } catch (error: any) {
            Alert.alert('Error', error.message);
          }
        },
      },
    ]);
  };

  const handleApproveTeacher = (id: string, name: string) => {
    Alert.alert(
      lang === 'en' ? 'Confirm' : 'Kumpirmahin',
      lang === 'en' ? `Approve ${name || 'this teacher'}?` : `I-approve si ${name || 'guro na ito'}?`,
      [
        { text: t.btnCancel, style: 'cancel' },
        {
          text: t.btnApprove,
          onPress: async () => {
            try {
              const userRef = doc(db, 'users', id);
              await updateDoc(userRef, { status: 'approved', verifiedAt: new Date().toISOString() });
              const teacherDoc = await getDoc(userRef);
              if (teacherDoc.exists()) {
                const teacherData = teacherDoc.data();
                if (teacherData.employeeId) {
                  const allowedRef = doc(db, 'allowed_teachers', teacherData.employeeId);
                  await updateDoc(allowedRef, { isRegistered: true }).catch(() => {});
                }
              }
              await writeAudit('approve_teacher', id, name);
              Alert.alert(lang === 'en' ? 'Success' : 'Tagumpay', `${name || 'Teacher'} ${t.toastSuccessApprove}`);
            } catch (error: any) {
              Alert.alert('Error', error.message);
            }
          },
        },
      ]
    );
  };

  const handleRejectTeacher = (id: string, name: string) => {
    Alert.alert(
      lang === 'en' ? 'Confirm Action' : 'Kumpirmahin',
      lang === 'en' ? `Are you sure you want to remove ${name}?` : `Sigurado ka bang nais mong tanggihan si ${name}?`,
      [
        { text: lang === 'en' ? 'Cancel' : 'I-cancel', style: 'cancel' },
        {
          text: t.btnReject,
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDoc(doc(db, 'users', id));
              await writeAudit('reject_teacher', id, name);
              Alert.alert('System Update', t.toastSuccessReject);
            } catch (error: any) {
              Alert.alert('Error', error.message);
            }
          },
        },
      ]
    );
  };

  const handleDeactivateTeacher = (id: string, name: string) => {
    Alert.alert(
      lang === 'en' ? 'Confirm' : 'Kumpirmahin',
      lang === 'en' ? `Deactivate ${name}? They will need re-approval.` : `I-deactivate si ${name}? Kailangan ng re-approval.`,
      [
        { text: t.btnCancel, style: 'cancel' },
        {
          text: t.btnDeactivate,
          style: 'destructive',
          onPress: async () => {
            try {
              await updateDoc(doc(db, 'users', id), { status: 'pending' });
              await writeAudit('deactivate_teacher', id, name);
              Alert.alert(lang === 'en' ? 'Success' : 'Tagumpay', `${name || 'Teacher'} ${t.toastSuccessDeactivate}`);
            } catch (error: any) {
              Alert.alert('Error', error.message);
            }
          },
        },
      ]
    );
  };

  const handleUpdateSecretKey = async () => {
    if (!secretKey.trim()) {
      Alert.alert('Error', lang === 'en' ? 'Key cannot be empty!' : 'Hindi pwedeng walang laman ang key!');
      return;
    }
    setUpdatingKey(true);
    try {
      await AsyncStorage.setItem('@admin_secret_key', secretKey.trim());
      await writeAudit('update_secret_key', 'admin_config', 'rotated');
      Alert.alert(lang === 'en' ? 'Security Updated' : 'Ligtas na Nabago', lang === 'en' ? 'The global admin secret key has been rotated and saved.' : 'Matagumpay na napalitan at na-save ang master dev code.');
    } catch (error: any) {
      Alert.alert('Error', error.message);
    } finally {
      setUpdatingKey(false);
    }
  };

  const filteredTeachers = teachers.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (item.fullName || '').toLowerCase().includes(q) || (item.email || '').toLowerCase().includes(q) || (item.school || '').toLowerCase().includes(q);
  });

  const filteredApproved = approvedTeachers.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (item.fullName || '').toLowerCase().includes(q) || (item.email || '').toLowerCase().includes(q) || (item.school || '').toLowerCase().includes(q);
  });

  const initials = (name: string) => {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header band */}
      <View style={styles.headerBand}>
        <View style={styles.headerInner}>
          <View>
            <Text style={styles.welcomeText}>{t.welcome}</Text>
            <Text style={styles.mainTitle}>{t.title}</Text>
          </View>
          <TouchableOpacity style={styles.logoutButton} onPress={handleLogout} activeOpacity={0.7}>
            <Ionicons name="log-out-outline" size={20} color="#EF4444" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollPadding}>
        {/* Action Button */}
        <TouchableOpacity style={styles.addDirectBtn} onPress={() => setModalVisible(true)} activeOpacity={0.85}>
          <Ionicons name="person-add" size={18} color="white" />
          <Text style={styles.addDirectBtnText}>{t.btnAddTeacher}</Text>
        </TouchableOpacity>

        {/* Summary Stats Cards */}
        <View style={styles.statsRow}>
          <View style={[styles.statCard, { borderLeftColor: '#F59E0B' }]}>
            <View style={styles.statIconWrap}>
              <Ionicons name="hourglass-outline" size={18} color="#F59E0B" />
            </View>
            <Text style={styles.statNumber}>{loadingTeachers ? '…' : globalStats.pendingTeachers}</Text>
            <Text style={styles.statLabel}>{t.cardPending}</Text>
          </View>
          <View style={[styles.statCard, { borderLeftColor: '#10B981' }]}>
            <View style={styles.statIconWrap}>
              <Ionicons name="checkmark-circle-outline" size={18} color="#10B981" />
            </View>
            <Text style={styles.statNumber}>{loadingTeachers ? '…' : globalStats.approvedTeachers}</Text>
            <Text style={styles.statLabel}>{t.cardApproved}</Text>
          </View>
          <View style={[styles.statCard, { borderLeftColor: '#3B82F6' }]}>
            <View style={styles.statIconWrap}>
              <Ionicons name="people-outline" size={18} color="#3B82F6" />
            </View>
            <Text style={styles.statNumber}>{globalStats.globalStudents}</Text>
            <Text style={styles.statLabel}>{t.cardStudents}</Text>
          </View>
          <View style={[styles.statCard, { borderLeftColor: '#8B5CF6' }]}>
            <View style={styles.statIconWrap}>
              <Ionicons name="analytics-outline" size={18} color="#8B5CF6" />
            </View>
            <Text style={styles.statNumber}>{globalStats.globalAccuracy}</Text>
            <Text style={styles.statLabel}>{t.cardAccuracy}</Text>
          </View>
        </View>

        <Text style={styles.statsFootnote}>
          {globalStats.totalSessions} {t.statSessions} · {lang === 'ph' ? 'real-time' : 'real-time'}
        </Text>

        {/* Search bar */}
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color="#9CA3AF" style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t.searchPlaceholder}
            placeholderTextColor="#BBB"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={18} color="#9CA3AF" />
            </TouchableOpacity>
          )}
        </View>

        {/* Tab Controllers */}
        <View style={styles.tabContainer}>
          <TouchableOpacity style={[styles.tabButton, activeTab === 'pending' && styles.tabButtonActive]} onPress={() => setActiveTab('pending')}>
            <Text style={[styles.tabText, activeTab === 'pending' && styles.tabTextActive]}>{t.tabPending}</Text>
            {globalStats.pendingTeachers > 0 && (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{globalStats.pendingTeachers}</Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={[styles.tabButton, activeTab === 'approved' && styles.tabButtonActive]} onPress={() => setActiveTab('approved')}>
            <Text style={[styles.tabText, activeTab === 'approved' && styles.tabTextActive]}>{t.tabApproved}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.tabButton, activeTab === 'settings' && styles.tabButtonActive]} onPress={() => setActiveTab('settings')}>
            <Text style={[styles.tabText, activeTab === 'settings' && styles.tabTextActive]}>{t.tabSettings}</Text>
          </TouchableOpacity>
        </View>

        {/* Tab 1: Pending Applications */}
        {activeTab === 'pending' && (
          <View style={styles.tableCard}>
            {loadingTeachers ? (
              <ActivityIndicator color={COLORS.primary} style={{ padding: 40 }} />
            ) : filteredTeachers.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name={searchQuery ? 'search-outline' : 'people-outline'} size={52} color="#D1D5DB" />
                <Text style={styles.emptyText}>{searchQuery ? t.noSearch : t.noPending}</Text>
              </View>
            ) : (
              <>
                <View style={styles.tableHeaderRow}>
                  <Text style={[styles.tableHeaderCell, { flex: 1.3 }]}>{t.tableName}</Text>
                  <Text style={[styles.tableHeaderCell, { flex: 1.2 }]}>{t.tableSchool}</Text>
                  <Text style={[styles.tableHeaderCell, { flex: 0.9, textAlign: 'right' }]}>{t.tableAction}</Text>
                </View>
                {filteredTeachers.map((item) => (
                  <View key={item.id} style={styles.tableBodyRow}>
                    <View style={{ flex: 1.3, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={styles.avatarCircle}>
                        <Text style={styles.avatarText}>{initials(item.fullName)}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.teacherName} numberOfLines={1}>{item.fullName || 'No Name'}</Text>
                        <Text style={styles.teacherEmail} numberOfLines={1}>{item.email}</Text>
                      </View>
                    </View>
                    <Text style={[styles.teacherSchool, { flex: 1.2 }]} numberOfLines={2}>{item.school || 'Not Specified'}</Text>
                    <View style={styles.actionColumn}>
                      <TouchableOpacity style={styles.actionButtonApprove} onPress={() => handleApproveTeacher(item.id, item.fullName)} activeOpacity={0.8}>
                        <Text style={styles.actionButtonText}>✓</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.actionButtonReject} onPress={() => handleRejectTeacher(item.id, item.fullName)} activeOpacity={0.8}>
                        <Text style={styles.actionButtonText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </>
            )}
          </View>
        )}

        {/* Tab 2: Approved Teachers */}
        {activeTab === 'approved' && (
          <View style={styles.tableCard}>
            {loadingTeachers ? (
              <ActivityIndicator color={COLORS.primary} style={{ padding: 40 }} />
            ) : filteredApproved.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name={searchQuery ? 'search-outline' : 'checkmark-circle-outline'} size={52} color="#D1D5DB" />
                <Text style={styles.emptyText}>{searchQuery ? t.noSearch : t.noApproved}</Text>
              </View>
            ) : (
              <>
                <View style={styles.tableHeaderRow}>
                  <Text style={[styles.tableHeaderCell, { flex: 1.3 }]}>{t.tableName}</Text>
                  <Text style={[styles.tableHeaderCell, { flex: 1.2 }]}>{t.tableSchool}</Text>
                  <Text style={[styles.tableHeaderCell, { flex: 0.9, textAlign: 'right' }]}>{t.tableAction}</Text>
                </View>
                {filteredApproved.map((item) => (
                  <View key={item.id} style={styles.tableBodyRow}>
                    <View style={{ flex: 1.3, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={[styles.avatarCircle, { backgroundColor: COLORS.mintSoft }]}>
                        <Text style={[styles.avatarText, { color: COLORS.success }]}>{initials(item.fullName)}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.teacherName} numberOfLines={1}>{item.fullName || 'No Name'}</Text>
                        <Text style={styles.teacherEmail} numberOfLines={1}>{item.email}</Text>
                      </View>
                    </View>
                    <Text style={[styles.teacherSchool, { flex: 1.2 }]} numberOfLines={2}>{item.school || 'Not Specified'}</Text>
                    <View style={styles.actionColumn}>
                      <TouchableOpacity style={styles.actionButtonDeactivate} onPress={() => handleDeactivateTeacher(item.id, item.fullName)} activeOpacity={0.8}>
                        <Text style={styles.actionButtonText}>⊘</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </>
            )}
          </View>
        )}

        {/* Tab 3: System Settings */}
        {activeTab === 'settings' && (
          <View style={styles.settingsCard}>
            <View style={styles.settingsHeader}>
              <Ionicons name="shield-checkmark-outline" size={22} color={COLORS.primary} />
              <Text style={styles.settingsTitle}>{t.secTitle}</Text>
            </View>
            <Text style={styles.settingsDesc}>{t.secDesc}</Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t.lblSecret}</Text>
              <TextInput
                style={styles.securityInput}
                value={secretKey}
                onChangeText={setSecretKey}
                secureTextEntry
                placeholder="Enter system master key"
                placeholderTextColor="#BBB"
              />
            </View>

            <TouchableOpacity style={[styles.btnSaveSettings, updatingKey && { opacity: 0.7 }]} onPress={handleUpdateSecretKey} disabled={updatingKey} activeOpacity={0.85}>
              {updatingKey ? (
                <ActivityIndicator color="white" />
              ) : (
                <Text style={styles.btnSaveSettingsText}>{t.btnUpdateKey}</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Modal */}
      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Ionicons name="person-add-outline" size={22} color={COLORS.primary} />
              <Text style={styles.modalTitle}>{lang === 'ph' ? 'Magdagdag sa Allowed Teachers' : 'Add to Allowed Teachers'}</Text>
            </View>

            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>{lang === 'ph' ? 'ID Number' : 'Teacher ID'}</Text>
              <TextInput style={styles.modalInput} placeholder={lang === 'ph' ? 'hal. 20-11761-573' : 'e.g. 20-11761-573'} placeholderTextColor="#BBB" value={teacherId} onChangeText={setTeacherId} />
            </View>
            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>{lang === 'ph' ? 'Buong Pangalan' : 'Full Name'}</Text>
              <TextInput style={styles.modalInput} placeholder={lang === 'ph' ? 'Juan Dela Cruz' : 'Juan Dela Cruz'} placeholderTextColor="#BBB" value={newFullName} onChangeText={setNewFullName} />
            </View>
            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>Email Address</Text>
              <TextInput style={styles.modalInput} placeholder="teacher@neu.edu.ph" placeholderTextColor="#BBB" keyboardType="email-address" autoCapitalize="none" value={newEmail} onChangeText={setNewEmail} />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.btnModalCancel} onPress={() => setModalVisible(false)} activeOpacity={0.8}>
                <Text style={styles.btnModalCancelText}>{t.btnCancel}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.btnModalSubmit, creatingTeacher && { opacity: 0.7 }]} onPress={handleAddTeacher} disabled={creatingTeacher} activeOpacity={0.85}>
                {creatingTeacher ? (
                  <ActivityIndicator color="white" size="small" />
                ) : (
                  <Text style={styles.btnModalSubmitText}>{lang === 'ph' ? 'I-save' : 'Save'}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cream },

  headerBand: { backgroundColor: COLORS.navy, paddingTop: 12, paddingBottom: 18, paddingHorizontal: '5%' },
  headerInner: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  welcomeText: { fontSize: scaleFont(10), color: 'rgba(255,255,255,0.7)', fontWeight: '700', letterSpacing: 1.5 },
  mainTitle: { fontSize: scaleFont(24), fontWeight: '900', color: 'white', marginTop: 2 },
  logoutButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.12)', justifyContent: 'center', alignItems: 'center' },

  scrollPadding: { paddingHorizontal: '5%', paddingBottom: 120, paddingTop: 16 },

  addDirectBtn: { flexDirection: 'row', backgroundColor: COLORS.mint, paddingVertical: 13, paddingHorizontal: 18, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 18, ...SHADOW },
  addDirectBtnText: { color: 'white', fontWeight: 'bold', fontSize: scaleFont(13) },

  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 8 },
  statCard: { flex: 1, minWidth: 78, backgroundColor: COLORS.white, padding: 14, borderRadius: RADIUS.md, borderLeftWidth: 4, ...SHADOW },
  statIconWrap: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  statNumber: { fontSize: scaleFont(20), fontWeight: '900', color: COLORS.ink },
  statLabel: { fontSize: scaleFont(9), color: COLORS.muted, fontWeight: '700', marginTop: 2 },
  statsFootnote: { fontSize: scaleFont(10), color: COLORS.muted, marginBottom: 16, textAlign: 'right' },

  searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.white, borderRadius: RADIUS.md, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 16, borderWidth: 1, borderColor: COLORS.border, ...SHADOW },
  searchInput: { flex: 1, fontSize: scaleFont(13), color: COLORS.ink },

  tabContainer: { flexDirection: 'row', backgroundColor: '#E5E7EB', borderRadius: RADIUS.pill, padding: 4, marginBottom: 16 },
  tabButton: { flex: 1, height: 40, justifyContent: 'center', alignItems: 'center', borderRadius: RADIUS.pill, flexDirection: 'row', gap: 6 },
  tabButtonActive: { backgroundColor: COLORS.white, ...SHADOW },
  tabText: { color: COLORS.muted, fontWeight: '700', fontSize: scaleFont(12) },
  tabTextActive: { color: COLORS.ink },
  tabBadge: { backgroundColor: COLORS.primary, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1, minWidth: 18, alignItems: 'center' },
  tabBadgeText: { color: 'white', fontSize: scaleFont(9), fontWeight: '900' },

  tableCard: { backgroundColor: COLORS.white, borderRadius: RADIUS.lg, padding: 14, ...SHADOW, overflow: 'hidden' },
  tableHeaderRow: { flexDirection: 'row', borderBottomWidth: 1, borderColor: COLORS.border, paddingBottom: 10, marginBottom: 6 },
  tableHeaderCell: { fontSize: scaleFont(10), fontWeight: '800', color: COLORS.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  tableBodyRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderColor: '#F3F4F6' },
  avatarCircle: { width: 36, height: 36, borderRadius: 18, backgroundColor: COLORS.sunnySoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: scaleFont(13), fontWeight: '900', color: '#92400E' },
  teacherName: { fontSize: scaleFont(14), fontWeight: 'bold', color: COLORS.ink },
  teacherEmail: { fontSize: scaleFont(10), color: COLORS.muted, marginTop: 1 },
  teacherSchool: { fontSize: scaleFont(12), color: COLORS.muted, paddingHorizontal: 4 },
  actionColumn: { flex: 0.9, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 },
  actionButtonApprove: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.mint, justifyContent: 'center', alignItems: 'center' },
  actionButtonReject: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.error, justifyContent: 'center', alignItems: 'center' },
  actionButtonDeactivate: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F59E0B', justifyContent: 'center', alignItems: 'center' },
  actionButtonText: { color: 'white', fontSize: scaleFont(13), fontWeight: 'bold' },
  emptyText: { textAlign: 'center', color: COLORS.muted, fontSize: scaleFont(13), padding: 24, fontWeight: '600' },
  emptyState: { alignItems: 'center', padding: 40, gap: 10 },

  settingsCard: { backgroundColor: COLORS.white, borderRadius: RADIUS.lg, padding: 20, ...SHADOW },
  settingsHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  settingsTitle: { fontSize: scaleFont(18), fontWeight: '800', color: COLORS.ink },
  settingsDesc: { fontSize: scaleFont(12), color: COLORS.muted, lineHeight: 18, marginBottom: 20 },
  inputGroup: { marginBottom: 20 },
  inputLabel: { fontSize: scaleFont(10), fontWeight: '700', color: COLORS.muted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  securityInput: { backgroundColor: '#F9FAFB', height: 52, borderRadius: RADIUS.md, paddingHorizontal: 18, fontSize: scaleFont(14), borderWidth: 1, borderColor: COLORS.border, color: COLORS.ink },
  btnSaveSettings: { backgroundColor: COLORS.primary, height: 52, borderRadius: RADIUS.md, justifyContent: 'center', alignItems: 'center', ...SHADOW },
  btnSaveSettingsText: { color: 'white', fontSize: scaleFont(14), fontWeight: 'bold' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContent: { width: '100%', maxWidth: 420, backgroundColor: COLORS.white, borderRadius: RADIUS.lg, padding: 22, ...SHADOW },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 },
  modalTitle: { fontSize: scaleFont(17), fontWeight: '800', color: COLORS.ink },
  modalField: { marginBottom: 12 },
  modalLabel: { fontSize: scaleFont(10), fontWeight: '700', color: COLORS.muted, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  modalInput: { backgroundColor: '#F9FAFB', height: 48, borderRadius: RADIUS.md, paddingHorizontal: 14, fontSize: scaleFont(13), borderWidth: 1, borderColor: COLORS.border, color: COLORS.ink },
  modalActions: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginTop: 8 },
  btnModalCancel: { flex: 1, height: 46, borderRadius: RADIUS.md, backgroundColor: '#F3F4F6', justifyContent: 'center', alignItems: 'center' },
  btnModalCancelText: { color: COLORS.muted, fontWeight: 'bold' },
  btnModalSubmit: { flex: 1, height: 46, borderRadius: RADIUS.md, backgroundColor: COLORS.mint, justifyContent: 'center', alignItems: 'center' },
  btnModalSubmitText: { color: 'white', fontWeight: 'bold' },
});