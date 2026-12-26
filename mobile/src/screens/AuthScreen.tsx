import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest } from '../api/client';
import { LondonEye3DView } from '../components/art/LondonEye3DView';
import type { LondonEyeSharedState } from '../graphics3d/scenes/LondonEyeScene';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

const STREAMS = [
  'CSE', 'AI & DS', 'IoT', 'Cyber Security', 'IT', 'ECE', 'EEE',
  'Mechanical', 'Civil', 'Chemical', 'Biotech', 'Commerce', 'Economics', 'Law', 'Other',
];
const TITLES = ['', 'Dr.', 'Prof.', 'Mr.', 'Ms.', 'Mx.', 'Other'];
const DESIGNATIONS = [
  'Assistant Professor', 'Associate Professor', 'Professor', 'HoD', 'Dean', 'Registrar', 'Student Affairs', 'Other',
];

const DEMO_ACCOUNTS = [
  { label: 'Student (Priya)', email: 'priya@snuchennai.edu.in', pass: 'Campus@123', badge: 'SNU' },
  { label: 'Club Head (Arjun)', email: 'arjun@snuchennai.edu.in', pass: 'Campus@123', badge: 'COORD' },
  { label: 'Faculty (Dr. Ananya)', email: 'dr.ananya@snuchennai.edu.in', pass: 'Campus@123', badge: 'FACULTY' },
  { label: 'Advisor (Prof. Karthik)', email: 'prof.karthik@snuchennai.edu.in', pass: 'Campus@123', badge: 'ADVISOR' },
  { label: 'Founder (Neel)', email: 'neel@campusline.dev', pass: 'NeelFounder!2026', badge: 'FOUNDER' },
  { label: 'Other College (Dev)', email: 'dev@demo.edu.in', pass: 'Campus@123', badge: 'DEMO' },
];

export const AuthScreen: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { login, completeSession, apiBaseUrl, updateApiBaseUrl } = useAuth();

  const [mode, setMode] = useState<'login' | 'register' | 'verify' | 'forgot' | 'reset'>('login');
  const [accountType, setAccountType] = useState<'student' | 'faculty_management'>('student');
  const [colleges, setColleges] = useState<any[]>([]);

  // Common fields
  const [email, setEmail] = useState('priya@snuchennai.edu.in');
  const [password, setPassword] = useState('Campus@123');
  const [name, setName] = useState('');

  // Student fields
  const [regNumber, setRegNumber] = useState('');
  const [batch, setBatch] = useState('2024-2028');
  const [gradYear, setGradYear] = useState('2028');
  const [stream, setStream] = useState('CSE');
  const [streamOther, setStreamOther] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [classSection, setClassSection] = useState('');

  // Faculty fields
  const [title, setTitle] = useState('Dr.');
  const [employeeId, setEmployeeId] = useState('');
  const [facultyType, setFacultyType] = useState<'faculty' | 'management'>('faculty');
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState('Assistant Professor');
  const [designationOther, setDesignationOther] = useState('');

  // Tokens & feedback
  const [verifyToken, setVerifyToken] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Dev inbox & server settings modal
  const [showInbox, setShowInbox] = useState(false);
  const [devEmails, setDevEmails] = useState<any[]>([]);
  const [showServerModal, setShowServerModal] = useState(false);
  const [serverDraft, setServerDraft] = useState(apiBaseUrl);

  useEffect(() => {
    apiRequest('/api/colleges/approved', { auth: false })
      .then(setColleges)
      .catch(() => {});
  }, [apiBaseUrl]);

  const handleLogin = async (customEmail?: string, customPass?: string) => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await login(customEmail ?? email, customPass ?? password);
    } catch (e: any) {
      setError(e.message || 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const body: any = { account_type: accountType, name, email, password };
      if (accountType === 'student') {
        body.student = {
          reg_number: regNumber,
          batch,
          graduation_year: parseInt(gradYear, 10) || 2028,
          stream,
          stream_other: stream === 'Other' ? streamOther : undefined,
          specialization: specialization || undefined,
          class_section: classSection || undefined,
        };
      } else {
        body.faculty = {
          title: title || undefined,
          employee_id: employeeId,
          faculty_type: facultyType,
          department,
          designation,
          designation_other: designation === 'Other' ? designationOther : undefined,
        };
      }
      const res = await apiRequest('/api/auth/register', { method: 'POST', auth: false, body });
      setInfo(res.message);
      if (res.dev_verification_token) {
        setVerifyToken(res.dev_verification_token);
      }
      setMode('verify');
    } catch (e: any) {
      setError(e.message || 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/verify-email', {
        method: 'POST',
        auth: false,
        body: { token: verifyToken, device_info: 'CampusLine App' },
      });
      await completeSession(res.access_token, res.refresh_token, res.user);
    } catch (e: any) {
      setError(e.message || 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        auth: false,
        body: { email },
      });
      setInfo(res.message);
      if (res.dev_reset_token) setResetToken(res.dev_reset_token);
      setMode('reset');
    } catch (e: any) {
      setError(e.message || 'Failed to send reset link');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        auth: false,
        body: { token: resetToken, new_password: newPassword },
      });
      setInfo(res.message);
      setMode('login');
    } catch (e: any) {
      setError(e.message || 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  const openDevInbox = async () => {
    setShowInbox(true);
    try {
      const rows = await apiRequest('/api/dev/emails', { auth: false });
      setDevEmails(rows);
    } catch {
      setDevEmails([]);
    }
  };

  const authSceneRef = useRef<LondonEyeSharedState>({
    wheelPos: 0,
    eventCount: 1,
    emptyMode: false,
    zoomProgress: 0,
    activeAccentHex: '#FBBF24',
  });

  useEffect(() => {
    const id = setInterval(() => {
      authSceneRef.current.wheelPos += 0.012;
    }, 50);
    return () => clearInterval(id);
  }, []);

  return (
    <View style={styles.root}>
      <LondonEye3DView isDark={theme.isDark} sharedRef={authSceneRef} />

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Top Utility Controls */}
        <View style={styles.topActions}>
          <TouchableOpacity
            onPress={() => {
              setServerDraft(apiBaseUrl);
              setShowServerModal(true);
            }}
            style={[styles.iconChip, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}
          >
            <Ionicons name="server-outline" size={16} color={theme.text} />
            <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>Server</Text>
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={openDevInbox}
              style={[styles.iconChip, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}
            >
              <Ionicons name="mail-open-outline" size={16} color={theme.accent} />
              <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>Dev Inbox</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={toggleTheme}
              style={[styles.iconChip, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}
            >
              <Ionicons name={theme.isDark ? 'sunny' : 'moon'} size={16} color={theme.accent} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Hero Departure Branding */}
        <View style={styles.hero}>
          <View style={styles.brandBadge}>
            <Ionicons name="compass" size={20} color="#FBBF24" />
            <Text style={styles.brandBadgeText}>BOARDING CAMPUS LIFE</Text>
          </View>
          <Text style={styles.heroTitle}>CampusLine</Text>
          <Text style={styles.heroSub}>
            Every club, forum, fest, ticket & OD sheet — unified on one scenic campus express.
          </Text>
        </View>

        {/* Main Frosted Glass Card */}
        <View style={[styles.card, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}>
          {/* Mode Tabs */}
          <View style={styles.tabRow}>
            <TouchableOpacity
              onPress={() => { setMode('login'); setError(null); }}
              style={[styles.tabBtn, mode === 'login' && { backgroundColor: theme.primary }]}
            >
              <Text style={[styles.tabText, { color: mode === 'login' ? '#FFF' : theme.text }]}>Log In</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => { setMode('register'); setError(null); }}
              style={[styles.tabBtn, (mode === 'register' || mode === 'verify') && { backgroundColor: theme.primary }]}
            >
              <Text style={[styles.tabText, { color: mode === 'register' || mode === 'verify' ? '#FFF' : theme.text }]}>
                Register
              </Text>
            </TouchableOpacity>
          </View>

          {error ? (
            <View style={styles.errorBanner}>
              <Ionicons name="alert-circle" size={16} color="#DC2626" />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {info ? (
            <View style={styles.infoBanner}>
              <Ionicons name="checkmark-circle" size={16} color="#059669" />
              <Text style={styles.infoText}>{info}</Text>
            </View>
          ) : null}

          {/* LOGIN */}
          {mode === 'login' && (
            <View style={{ gap: 12 }}>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="College Email (e.g. priya@snuchennai.edu.in)"
                placeholderTextColor={theme.textMuted}
                autoCapitalize="none"
                keyboardType="email-address"
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Password"
                placeholderTextColor={theme.textMuted}
                secureTextEntry
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                onPress={() => handleLogin()}
                disabled={busy}
              >
                {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryBtnText}>Board CampusLine</Text>}
              </TouchableOpacity>

              <TouchableOpacity onPress={() => setMode('forgot')} style={{ alignSelf: 'center', paddingVertical: 4 }}>
                <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 13 }}>Forgot password?</Text>
              </TouchableOpacity>

              {/* 1-Tap Demo Accounts for Judges */}
              <View style={styles.demoSection}>
                <Text style={[styles.demoHeading, { color: theme.textMuted }]}>
                  ONE-TAP DEMO ACCOUNTS (SAMPLE DATA)
                </Text>
                <View style={styles.demoGrid}>
                  {DEMO_ACCOUNTS.map((d) => (
                    <TouchableOpacity
                      key={d.email}
                      onPress={() => {
                        setEmail(d.email);
                        setPassword(d.pass);
                        handleLogin(d.email, d.pass);
                      }}
                      style={[styles.demoChip, { backgroundColor: theme.card, borderColor: theme.border }]}
                    >
                      <Text style={{ fontSize: 10, fontWeight: '900', color: theme.accent }}>{d.badge}</Text>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }}>{d.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          )}

          {/* REGISTER */}
          {mode === 'register' && (
            <View style={{ gap: 10 }}>
              <Text style={{ fontSize: 12, color: theme.textMuted }}>
                Approved domains: {colleges.map((c) => `@${c.domain}`).join(', ') || '@snuchennai.edu.in'}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['student', 'faculty_management'] as const).map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setAccountType(t)}
                    style={[
                      styles.rolePill,
                      {
                        borderColor: accountType === t ? theme.primary : theme.border,
                        backgroundColor: accountType === t ? theme.primarySoft : theme.card,
                      },
                    ]}
                  >
                    <Text style={{ color: accountType === t ? theme.primary : theme.text, fontWeight: '800', fontSize: 13 }}>
                      {t === 'student' ? 'Student' : 'Faculty / Management'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Full Name (matches College ID)"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="College Email (@snuchennai.edu.in)"
                placeholderTextColor={theme.textMuted}
                autoCapitalize="none"
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Password (min 8 chars)"
                placeholderTextColor={theme.textMuted}
                secureTextEntry
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />

              {accountType === 'student' ? (
                <>
                  <TextInput
                    value={regNumber}
                    onChangeText={setRegNumber}
                    placeholder="Registration Number (e.g. 24110301)"
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      value={batch}
                      onChangeText={setBatch}
                      placeholder="Batch (2024-2028)"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                    <TextInput
                      value={gradYear}
                      onChangeText={setGradYear}
                      placeholder="Grad Year"
                      keyboardType="number-pad"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { width: 110, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                  </View>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>STREAM</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {STREAMS.map((s) => (
                      <TouchableOpacity
                        key={s}
                        onPress={() => setStream(s)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: stream === s ? theme.primary : theme.card,
                            borderColor: theme.border,
                          },
                        ]}
                      >
                        <Text style={{ color: stream === s ? '#FFF' : theme.text, fontSize: 12, fontWeight: '700' }}>{s}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  {stream === 'Other' && (
                    <TextInput
                      value={streamOther}
                      onChangeText={setStreamOther}
                      placeholder="Specify Stream"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                  )}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      value={specialization}
                      onChangeText={setSpecialization}
                      placeholder="Specialization (Optional)"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                    <TextInput
                      value={classSection}
                      onChangeText={setClassSection}
                      placeholder="Class e.g. IOT-B"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { width: 130, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                  </View>
                </>
              ) : (
                <>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>TITLE (OPTIONAL)</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {TITLES.map((t) => (
                      <TouchableOpacity
                        key={t || 'none'}
                        onPress={() => setTitle(t)}
                        style={[
                          styles.chip,
                          { backgroundColor: title === t ? theme.primary : theme.card, borderColor: theme.border },
                        ]}
                      >
                        <Text style={{ color: title === t ? '#FFF' : theme.text, fontSize: 12, fontWeight: '700' }}>
                          {t || 'None'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      value={employeeId}
                      onChangeText={setEmployeeId}
                      placeholder="Employee ID"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                    <TouchableOpacity
                      onPress={() => setFacultyType(facultyType === 'faculty' ? 'management' : 'faculty')}
                      style={[styles.chip, { justifyContent: 'center', backgroundColor: theme.primarySoft, borderColor: theme.primary }]}
                    >
                      <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12 }}>
                        Type: {facultyType === 'faculty' ? 'Faculty' : 'Management'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <TextInput
                    value={department}
                    onChangeText={setDepartment}
                    placeholder="Department (e.g. Computer Science)"
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                  />
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>DESIGNATION</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {DESIGNATIONS.map((d) => (
                      <TouchableOpacity
                        key={d}
                        onPress={() => setDesignation(d)}
                        style={[
                          styles.chip,
                          { backgroundColor: designation === d ? theme.primary : theme.card, borderColor: theme.border },
                        ]}
                      >
                        <Text style={{ color: designation === d ? '#FFF' : theme.text, fontSize: 12, fontWeight: '700' }}>{d}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  {designation === 'Other' && (
                    <TextInput
                      value={designationOther}
                      onChangeText={setDesignationOther}
                      placeholder="Specify Designation"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                  )}
                </>
              )}

              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: theme.primary, marginTop: 6 }]}
                onPress={handleRegister}
                disabled={busy}
              >
                {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryBtnText}>Send Verification Link</Text>}
              </TouchableOpacity>
            </View>
          )}

          {/* EMAIL VERIFY */}
          {mode === 'verify' && (
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16 }}>Verify College Email</Text>
              <Text style={{ color: theme.textMuted, fontSize: 13 }}>
                Your account is created ONLY after clicking the single-use verification link sent to your college inbox.
                In local mode, the token is pre-filled or available in Dev Inbox above.
              </Text>
              <TextInput
                value={verifyToken}
                onChangeText={setVerifyToken}
                placeholder="Paste verification token"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: theme.success }]}
                onPress={handleVerifyEmail}
                disabled={busy}
              >
                {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryBtnText}>Verify & Create Account</Text>}
              </TouchableOpacity>
            </View>
          )}

          {/* FORGOT / RESET PASSWORD */}
          {mode === 'forgot' && (
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16 }}>Reset Password by Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="Your College Email"
                placeholderTextColor={theme.textMuted}
                autoCapitalize="none"
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TouchableOpacity style={[styles.primaryBtn, { backgroundColor: theme.primary }]} onPress={handleForgot} disabled={busy}>
                <Text style={styles.primaryBtnText}>Send Reset Link</Text>
              </TouchableOpacity>
            </View>
          )}

          {mode === 'reset' && (
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16 }}>Choose New Password</Text>
              <TextInput
                value={resetToken}
                onChangeText={setResetToken}
                placeholder="Reset Token (check Dev Inbox)"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TextInput
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="New Password (min 8 chars)"
                placeholderTextColor={theme.textMuted}
                secureTextEntry
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TouchableOpacity style={[styles.primaryBtn, { backgroundColor: theme.primary }]} onPress={handleResetPassword} disabled={busy}>
                <Text style={styles.primaryBtnText}>Update Password</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Built-in Dev Email Inbox Modal */}
      <Modal visible={showInbox} animationType="slide" transparent onRequestClose={() => setShowInbox(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            <View style={styles.modalHead}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: theme.text }}>Built-in Dev Email Inbox</Text>
              <TouchableOpacity onPress={() => setShowInbox(false)}>
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 380 }}>
              {devEmails.length === 0 ? (
                <Text style={{ color: theme.textMuted, paddingVertical: 20 }}>No emails sent yet.</Text>
              ) : (
                devEmails.map((em) => (
                  <View key={em.id} style={[styles.emailRow, { borderColor: theme.border }]}>
                    <Text style={{ fontWeight: '800', color: theme.text, fontSize: 13 }}>{em.subject}</Text>
                    <Text style={{ fontSize: 11, color: theme.primary }}>To: {em.to_email}</Text>
                    <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 4 }}>{em.body_text}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Server URL Configuration Modal (for connecting phone to laptop Wi-Fi IP) */}
      <Modal visible={showServerModal} animationType="fade" transparent onRequestClose={() => setShowServerModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: theme.text, marginBottom: 6 }}>Backend Server URL</Text>
            <Text style={{ fontSize: 12, color: theme.textMuted, marginBottom: 12 }}>
              When testing on your iPhone or Android phone over Wi-Fi, set this to your laptop’s local IP (e.g. http://192.168.1.12:8000).
            </Text>
            <TextInput
              value={serverDraft}
              onChangeText={setServerDraft}
              autoCapitalize="none"
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }]}
                onPress={() => setShowServerModal(false)}
              >
                <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1, backgroundColor: theme.primary }]}
                onPress={async () => {
                  await updateApiBaseUrl(serverDraft);
                  setShowServerModal(false);
                }}
              >
                <Text style={styles.primaryBtnText}>Save URL</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 18, paddingTop: 46, paddingBottom: 40, maxWidth: 520, width: '100%', alignSelf: 'center' },
  topActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  iconChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  hero: { alignItems: 'center', marginBottom: 18 },
  brandBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 8,
  },
  brandBadgeText: { color: '#FDE68A', fontSize: 10, fontWeight: '900', letterSpacing: 1.4 },
  heroTitle: { fontSize: 38, fontWeight: '900', color: '#FFFFFF', textShadowColor: 'rgba(15,23,42,0.55)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 12 },
  heroSub: {
    fontSize: 13,
    color: '#F8FAFC',
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.56)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
  },
  card: { borderRadius: 26, padding: 20, borderWidth: 1.2 },
  tabRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  tabBtn: { flex: 1, paddingVertical: 10, borderRadius: 14, alignItems: 'center' },
  tabText: { fontWeight: '800', fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14 },
  primaryBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  rolePill: { flex: 1, borderWidth: 1.5, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(220,38,38,0.12)', padding: 10, borderRadius: 12, marginBottom: 10 },
  errorText: { color: '#DC2626', fontSize: 12.5, fontWeight: '700', flex: 1 },
  infoBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(5,150,105,0.12)', padding: 10, borderRadius: 12, marginBottom: 10 },
  infoText: { color: '#059669', fontSize: 12.5, fontWeight: '700', flex: 1 },
  demoSection: { marginTop: 8, paddingTop: 14, borderTopWidth: 1, borderTopColor: 'rgba(148,163,184,0.22)' },
  demoHeading: { fontSize: 10, fontWeight: '900', letterSpacing: 1.1, marginBottom: 8, textAlign: 'center' },
  demoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  demoChip: { width: '48%', borderWidth: 1, borderRadius: 12, padding: 10 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.72)', justifyContent: 'center', padding: 20 },
  modalCard: { borderRadius: 22, padding: 20, borderWidth: 1, maxWidth: 480, width: '100%', alignSelf: 'center' },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  emailRow: { borderBottomWidth: 1, paddingVertical: 10 },
});
