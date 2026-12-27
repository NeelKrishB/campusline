import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest } from '../api/client';
import { LiquidGlassCard } from '../components/LiquidGlass';
import { useAuth } from '../context/AuthContext';
import { useGraphicsSettings } from '../context/GraphicsSettingsContext';
import { useTheme } from '../theme/ThemeContext';

/**
 * Luggage-Tag Travel Profile + Global 3D Graphics Settings (HIGH / ULTRA) & Preferences.
 */
export const ProfileScreen: React.FC<{ viewUserId?: string | null; onCloseModal?: () => void }> = ({
  viewUserId,
  onCloseModal,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();
  const {
    profile: gfxProfile,
    shadowSoftness,
    gyroEnabled,
    soundEnabled,
    setProfile: setGfxProfile,
    setShadowSoftness,
    setGyroEnabled,
    setSoundEnabled,
  } = useGraphicsSettings();
  const isSelf = !viewUserId || viewUserId === user?.id;

  const [profile, setProfile] = useState<any>(null);
  const [notifPrefs, setNotifPrefs] = useState<any>(null);
  const [editing, setEditing] = useState(false);
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [newInternRole, setNewInternRole] = useState('');
  const [newInternOrg, setNewInternOrg] = useState('');
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiRequest(isSelf ? '/api/profiles/me' : `/api/profiles/${viewUserId}`);
      setProfile(data);
      const sp = data.student_profile || data.faculty_profile;
      setHeadline(sp?.headline || '');
      setBio(sp?.bio || '');
      setSkillsText((data.student_profile?.skills || []).join(', '));
      if (isSelf) {
        const np = await apiRequest('/api/notifications/preferences');
        setNotifPrefs(np);
      }
    } catch {}
  }, [isSelf, viewUserId]);

  useEffect(() => {
    load();
  }, [load]);

  const saveProfile = async () => {
    const skills = skillsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const body: any = { headline, bio };
    if (profile?.student_profile) {
      body.skills = skills;
      if (newInternRole.trim() && newInternOrg.trim()) {
        body.internships = [
          ...(profile.student_profile.internships || []),
          { role: newInternRole.trim(), company: newInternOrg.trim(), period: '2026' },
        ];
      }
    }
    const updated = await apiRequest('/api/profiles/me', { method: 'PATCH', body });
    setProfile(updated);
    setNewInternRole('');
    setNewInternOrg('');
    setEditing(false);
    setSavedBanner('Profile updated!');
    setTimeout(() => setSavedBanner(null), 2500);
  };

  const togglePref = async (key: string, val: boolean) => {
    const next = { ...notifPrefs, [key]: val };
    setNotifPrefs(next);
    await apiRequest('/api/notifications/preferences', { method: 'PUT', body: next });
  };

  const content = !profile ? (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.bg }}>
      <ActivityIndicator size="large" color={theme.primary} />
    </View>
  ) : (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      {onCloseModal && (
        <TouchableOpacity onPress={onCloseModal} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 }}>
          <Ionicons name="arrow-back" size={22} color={theme.text} />
          <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>Back</Text>
        </TouchableOpacity>
      )}

      {/* LinkedIn-Style Header Banner Card */}
      <View style={[styles.heroCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={[styles.coverBand, { backgroundColor: theme.primary }]} />
        <View style={styles.avatarRow}>
          <View style={[styles.bigAvatar, { backgroundColor: theme.bgElevated, borderColor: theme.card }]}>
            <Text style={{ fontSize: 28, fontWeight: '900', color: theme.primary }}>
              {(profile.name || 'U').slice(0, 1).toUpperCase()}
            </Text>
          </View>
          {isSelf && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setEditing((v) => !v)}
                style={[styles.pillBtn, { backgroundColor: theme.primarySoft }]}
              >
                <Ionicons name="create-outline" size={16} color={theme.primary} />
                <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12 }}>
                  {editing ? 'Cancel' : 'Edit Profile'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={toggleTheme} style={[styles.pillBtn, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name={theme.isDark ? 'sunny' : 'moon'} size={16} color={theme.accent} />
              </TouchableOpacity>
            </View>
          )}
        </View>

        <View style={{ paddingHorizontal: 18, paddingBottom: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ fontSize: 22, fontWeight: '900', color: theme.text }}>{profile.name}</Text>
            {profile.verification_status === 'verified' && (
              <Ionicons name="checkmark-circle" size={18} color="#059669" />
            )}
          </View>
          <Text style={{ fontSize: 13.5, fontWeight: '700', color: theme.primary, marginTop: 2 }}>
            {profile.student_profile?.headline ||
              profile.faculty_profile?.headline ||
              (profile.student_profile
                ? `${profile.student_profile.stream} · Batch ${profile.student_profile.batch}`
                : `${profile.faculty_profile?.designation || ''} · ${profile.faculty_profile?.department || ''}`)}
          </Text>
          <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 4 }}>
            {profile.college_name} · {profile.email}
            {profile.student_profile?.reg_number ? ` · Reg ${profile.student_profile.reg_number}` : ''}
            {profile.student_profile?.class_section ? ` · ${profile.student_profile.class_section}` : ''}
          </Text>
          {(profile.student_profile?.bio || profile.faculty_profile?.bio) && !editing && (
            <Text style={{ color: theme.text, fontSize: 13.5, marginTop: 10, lineHeight: 20 }}>
              {profile.student_profile?.bio || profile.faculty_profile?.bio}
            </Text>
          )}

          {savedBanner && <Text style={{ color: '#059669', fontWeight: '800', marginTop: 8 }}>{savedBanner}</Text>}

          {editing && isSelf && (
            <View style={{ gap: 10, marginTop: 12 }}>
              <TextInput
                value={headline}
                onChangeText={setHeadline}
                placeholder="Headline (e.g. AI & Full-Stack Builder)"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              />
              <TextInput
                value={bio}
                onChangeText={setBio}
                placeholder="About / Bio"
                multiline
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated, minHeight: 70 }]}
              />
              {profile.student_profile && (
                <>
                  <TextInput
                    value={skillsText}
                    onChangeText={setSkillsText}
                    placeholder="Skills (comma-separated: Python, React Native, Figma)"
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      value={newInternRole}
                      onChangeText={setNewInternRole}
                      placeholder="Add Internship Role"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                    />
                    <TextInput
                      value={newInternOrg}
                      onChangeText={setNewInternOrg}
                      placeholder="Company"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                    />
                  </View>
                </>
              )}
              <TouchableOpacity style={[styles.saveBtn, { backgroundColor: theme.primary }]} onPress={saveProfile}>
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Save Profile Changes</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      {/* Skills */}
      {profile.student_profile?.skills?.length > 0 && (
        <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.secHead, { color: theme.text }]}>Skills</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {profile.student_profile.skills.map((s: string) => (
              <View key={s} style={[styles.skillPill, { backgroundColor: theme.primarySoft }]}>
                <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12 }}>{s}</Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {/* Internships, Experience & Certifications */}
      {profile.student_profile && (
        <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
          <Text style={[styles.secHead, { color: theme.text }]}>Experience, Internships & Certifications</Text>
          {(profile.student_profile.internships || []).map((x: any, idx: number) => (
            <Text key={`i${idx}`} style={{ color: theme.text, fontSize: 13 }}>
              💼 {x.role} at {x.company} ({x.period})
            </Text>
          ))}
          {(profile.student_profile.experience || []).map((x: any, idx: number) => (
            <Text key={`e${idx}`} style={{ color: theme.text, fontSize: 13 }}>
              🚀 {x.role} — {x.org} ({x.period})
            </Text>
          ))}
          {(profile.student_profile.certifications || []).map((x: any, idx: number) => (
            <Text key={`c${idx}`} style={{ color: theme.textMuted, fontSize: 12.5 }}>
              🏅 {x.title} · {x.issuer} ({x.year})
            </Text>
          ))}
        </View>
      )}

      {/* Campus Clubs & Verified Event Participation */}
      <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
        <Text style={[styles.secHead, { color: theme.text }]}>Campus Clubs & Participation</Text>
        {(profile.club_roles || []).map((r: any) => (
          <Text key={r.club_id} style={{ color: theme.text, fontSize: 13 }}>
            🎫 {r.club_name} — <Text style={{ fontWeight: '800', color: theme.primary }}>{r.custom_title || r.role}</Text>
          </Text>
        ))}
        {(profile.participation || []).map((p: any) => (
          <Text key={p.event_id} style={{ color: theme.textMuted, fontSize: 12.5 }}>
            🎡 {p.event_title} {p.attended ? '· Verified Attendance ✓' : '· Registered'}
          </Text>
        ))}
      </View>

      {/* Global 3D Graphics Engine & Appearance Settings (HIGH / ULTRA + Independent PCF + Gyro + Spatial Audio) */}
      {isSelf && (
        <LiquidGlassCard isDark={theme.isDark} radius={24} contentStyle={{ padding: 16, gap: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View>
              <Text style={{ fontSize: 10, fontWeight: '900', color: theme.accent, letterSpacing: 1.2 }}>
                APPEARANCE & 3D ENGINE
              </Text>
              <Text style={[styles.secHead, { color: theme.text, marginBottom: 0 }]}>Graphics Quality</Text>
            </View>
            <TouchableOpacity onPress={toggleTheme} style={[styles.pillBtn, { backgroundColor: theme.primarySoft }]}>
              <Ionicons name={theme.isDark ? 'moon' : 'sunny'} size={15} color={theme.accent} />
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 11.5 }}>
                {theme.isDark ? 'Night Gold' : 'Morning Silver'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Two Interactive HIGH / ULTRA Selection Cards with Clear Active State (Part 6) */}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {[
              {
                key: 'high' as const,
                title: 'HIGH',
                subtitle: '1024px PCF · Balanced Reflections · 60 FPS Target',
                icon: 'speedometer-outline' as const,
                accent: '#0EA5E9',
              },
              {
                key: 'ultra' as const,
                title: 'ULTRA',
                subtitle: '2048px Soft PCF · Max Reflections · Full Post-FX',
                icon: 'sparkles' as const,
                accent: '#F59E0B',
              },
            ].map((opt) => {
              const active = gfxProfile === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => setGfxProfile(opt.key)}
                  activeOpacity={0.86}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${opt.title} 3D graphics quality`}
                  style={[
                    styles.gfxCard,
                    {
                      backgroundColor: active
                        ? theme.isDark
                          ? 'rgba(245, 158, 11, 0.16)'
                          : 'rgba(2, 132, 199, 0.12)'
                        : theme.bgElevated,
                      borderColor: active ? opt.accent : theme.border,
                      borderWidth: active ? 2 : 1,
                    },
                  ]}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Ionicons name={opt.icon} size={18} color={active ? opt.accent : theme.textMuted} />
                    {active && (
                      <View style={{ backgroundColor: opt.accent, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 }}>
                        <Text style={{ color: '#0F172A', fontWeight: '900', fontSize: 9 }}>ACTIVE</Text>
                      </View>
                    )}
                  </View>
                  <Text style={{ fontSize: 16, fontWeight: '900', color: theme.text, marginTop: 6 }}>{opt.title}</Text>
                  <Text style={{ fontSize: 10.5, color: theme.textMuted, marginTop: 2, lineHeight: 14 }}>
                    {opt.subtitle}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Independent Shadow Softness (PCF Filter Radius) */}
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>PCF Shadow Softness</Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Independent from shadow resolution</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {(['soft', 'crisp'] as const).map((mode) => (
                <TouchableOpacity
                  key={mode}
                  onPress={() => setShadowSoftness(mode)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: shadowSoftness === mode ? theme.primary : theme.bgElevated,
                    borderWidth: 1,
                    borderColor: shadowSoftness === mode ? theme.primary : theme.border,
                  }}
                >
                  <Text style={{ color: shadowSoftness === mode ? '#FFF' : theme.text, fontSize: 11, fontWeight: '800' }}>
                    {mode === 'soft' ? 'Soft PCF' : 'Crisp PCF'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.switchRow}>
            <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>Gyroscope 3D Parallax (≤ 4°)</Text>
            <Switch value={gyroEnabled} onValueChange={setGyroEnabled} />
          </View>

          <View style={styles.switchRow}>
            <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>Spatial Station & Railway Audio (Optional)</Text>
            <Switch value={soundEnabled} onValueChange={setSoundEnabled} />
          </View>
        </LiquidGlassCard>
      )}

      {/* Notification & Reminder Settings + Logout (Self only) */}
      {isSelf && notifPrefs && (
        <LiquidGlassCard isDark={theme.isDark} radius={24} contentStyle={{ padding: 16, gap: 10 }}>
          <Text style={[styles.secHead, { color: theme.text }]}>Notification & Reminder Settings</Text>
          {[
            { k: 'email_critical_enabled', l: 'Email for critical alerts (payment, cancel, waitlist)' },
            { k: 'reminder_24h', l: '24-hour event reminders' },
            { k: 'reminder_1h', l: '1-hour event reminders' },
            { k: 'deadline_reminders', l: 'Registration deadline & key date reminders' },
          ].map((row) => (
            <View key={row.k} style={styles.switchRow}>
              <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>{row.l}</Text>
              <Switch value={Boolean(notifPrefs[row.k])} onValueChange={(v) => togglePref(row.k, v)} />
            </View>
          ))}

          <TouchableOpacity
            onPress={logout}
            style={[styles.logoutBtn, { borderColor: theme.danger, marginTop: 10 }]}
          >
            <Ionicons name="log-out-outline" size={18} color={theme.danger} />
            <Text style={{ color: theme.danger, fontWeight: '900' }}>Log Out of CampusLine</Text>
          </TouchableOpacity>
        </LiquidGlassCard>
      )}
    </ScrollView>
  );

  if (onCloseModal) {
    return (
      <Modal visible={Boolean(viewUserId)} animationType="slide" onRequestClose={onCloseModal}>
        {content}
      </Modal>
    );
  }
  return content;
};

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 50, paddingBottom: 110, gap: 14, maxWidth: 620, width: '100%', alignSelf: 'center' },
  heroCard: { borderRadius: 26, borderWidth: 1.2, overflow: 'hidden', shadowColor: '#020617', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.18, shadowRadius: 20, elevation: 8 },
  coverBand: { height: 84 },
  avatarRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', paddingHorizontal: 18, marginTop: -36, marginBottom: 10 },
  bigAvatar: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, alignItems: 'center', justifyContent: 'center', shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.22, shadowRadius: 12, elevation: 6 },
  pillBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999 },
  sectionCard: { borderRadius: 22, padding: 16, borderWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.12, shadowRadius: 14, elevation: 5 },
  secHead: { fontSize: 16, fontWeight: '900', marginBottom: 6 },
  skillPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13.5 },
  saveBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  gfxCard: { flex: 1, borderRadius: 18, padding: 12 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderRadius: 16, paddingVertical: 13 },
});
