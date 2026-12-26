import React, { useCallback, useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest } from '../api/client';
import { AuthImage } from '../components/AuthImage';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

/**
 * Section 4: Founder Command Center (Neel, Sruthi & Admin ONLY).
 * - ID Review Queue (inspect encrypted ID & selfie -> logged in IdImageAccessLog!)
 * - Reports (Account Reports + Reported Messages ONLY — never unreported private chats)
 * - Approved College Domains & Timezones
 * - Searchable Database of all Students & Faculty + Disable/Restore + Graduation Sweep + Stuck Club Reassign
 * - Immutable Audit Log
 */
export const FounderDashboardScreen: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();

  const [tab, setTab] = useState<'queue' | 'reports' | 'domains' | 'directory' | 'audit'>('queue');
  const [overview, setOverview] = useState<any>(null);
  const [verifications, setVerifications] = useState<any[]>([]);
  const [accountReports, setAccountReports] = useState<any[]>([]);
  const [messageReports, setMessageReports] = useState<any[]>([]);
  const [colleges, setColleges] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [clubs, setClubs] = useState<any[]>([]);
  const [audit, setAudit] = useState<any>(null);

  // Inputs
  const [rejectReason, setRejectReason] = useState('');
  const [newColName, setNewColName] = useState('');
  const [newColDomain, setNewColDomain] = useState('');
  const [newColTz, setNewColTz] = useState('Asia/Kolkata');
  const [userSearch, setUserSearch] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [ov, vers, areps, mreps, cols, us, cls, aud] = await Promise.all([
        apiRequest('/api/founder/overview'),
        apiRequest('/api/founder/verifications?status_filter=pending_review'),
        apiRequest('/api/founder/reports/accounts?status_filter=all'),
        apiRequest('/api/founder/reports/messages?status_filter=all'),
        apiRequest('/api/founder/colleges'),
        apiRequest(`/api/founder/users?q=${encodeURIComponent(userSearch.trim())}`),
        apiRequest('/api/founder/clubs'),
        apiRequest('/api/founder/audit-logs'),
      ]);
      setOverview(ov);
      setVerifications(vers);
      setAccountReports(areps);
      setMessageReports(mreps);
      setColleges(cols);
      setUsers(us);
      setClubs(cls);
      setAudit(aud);
    } catch {}
  }, [userSearch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={[styles.header, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 10, fontWeight: '900', color: '#F59E0B', letterSpacing: 1.4 }}>
            FOUNDER COMMAND CENTER
          </Text>
          <Text style={{ fontSize: 20, fontWeight: '900', color: theme.text }}>{user?.name}</Text>
        </View>
        <TouchableOpacity onPress={toggleTheme} style={styles.iconBtn}>
          <Ionicons name={theme.isDark ? 'sunny' : 'moon'} size={20} color={theme.accent} />
        </TouchableOpacity>
        <TouchableOpacity onPress={logout} style={styles.iconBtn}>
          <Ionicons name="log-out-outline" size={20} color={theme.danger} />
        </TouchableOpacity>
      </View>

      {/* KPI Ribbon */}
      {overview && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.kpiRow} style={{ maxHeight: 84 }}>
          {[
            { l: 'ID Queue', v: overview.pending_verifications, c: '#F59E0B' },
            { l: 'Acct Reports', v: overview.open_account_reports, c: '#EF4444' },
            { l: 'Msg Reports', v: overview.open_message_reports, c: '#EC4899' },
            { l: 'Colleges', v: overview.approved_colleges, c: '#0EA5E9' },
            { l: 'Students', v: overview.total_students, c: '#10B981' },
            { l: 'Faculty', v: overview.total_faculty, c: '#8B5CF6' },
          ].map((k) => (
            <View key={k.l} style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: k.c }]}>
              <Text style={{ fontSize: 20, fontWeight: '900', color: k.c }}>{k.v}</Text>
              <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>{k.l}</Text>
            </View>
          ))}
        </ScrollView>
      )}

      {/* Tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow} style={{ maxHeight: 50 }}>
        {[
          { k: 'queue', l: 'ID Review Queue' },
          { k: 'reports', l: 'Reports' },
          { k: 'domains', l: 'Domains' },
          { k: 'directory', l: 'Directory & Controls' },
          { k: 'audit', l: 'Audit Log' },
        ].map((t) => (
          <TouchableOpacity
            key={t.k}
            onPress={() => setTab(t.k as any)}
            style={[styles.tabPill, { backgroundColor: tab === t.k ? theme.primary : theme.card, borderColor: theme.border }]}
          >
            <Text style={{ color: tab === t.k ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12.5 }}>{t.l}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.body}>
        {banner && (
          <View style={{ backgroundColor: 'rgba(5,150,105,0.14)', padding: 12, borderRadius: 12 }}>
            <Text style={{ color: '#059669', fontWeight: '800', fontSize: 12.5 }}>{banner}</Text>
          </View>
        )}

        {/* TAB 1: ID REVIEW QUEUE */}
        {tab === 'queue' && (
          <View style={{ gap: 12 }}>
            <TextInput
              value={rejectReason}
              onChangeText={setRejectReason}
              placeholder="Reason (required for Reject or Retake)"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
            {verifications.length === 0 ? (
              <Text style={{ color: theme.textMuted }}>No pending ID verifications in queue.</Text>
            ) : (
              verifications.map((v) => (
                <View key={v.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                  <Text style={{ fontWeight: '900', color: theme.text, fontSize: 16 }}>
                    {v.user?.name} ({v.user?.role})
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.textMuted }}>
                    {v.user?.email} · {v.user?.college_name} · Prompt: “{v.liveness_prompt}”
                  </Text>

                  {/* Encrypted ID Card & Selfie streamed with Bearer auth -> logs IdImageAccessLog! */}
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <AuthImage path={v.id_card_image_url} style={styles.idPreview} resizeMode="contain" />
                    <AuthImage path={v.selfie_image_url} style={styles.idPreview} resizeMode="contain" />
                  </View>

                  <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                    Auto Checks: Blur={v.heuristic_report?.id_card?.blur_variance}, Glare={v.heuristic_report?.id_card?.glare_ratio}, OCR Name={String(v.heuristic_report?.ocr?.name_readable)}, Spoof={v.heuristic_report?.id_card?.screen_or_printout_score}
                  </Text>

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.btn, { flex: 1, backgroundColor: '#059669' }]}
                      onPress={async () => {
                        await apiRequest(`/api/founder/verifications/${v.id}/decision`, {
                          method: 'POST',
                          body: { decision: 'approved' },
                        });
                        setBanner(`Approved ${v.user?.name}!`);
                        loadAll();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.btn, { flex: 1, backgroundColor: '#D97706' }]}
                      onPress={async () => {
                        await apiRequest(`/api/founder/verifications/${v.id}/decision`, {
                          method: 'POST',
                          body: { decision: 'retake_required', reason: rejectReason || 'Blurry photo, please retake' },
                        });
                        setBanner(`Requested retake from ${v.user?.name}.`);
                        loadAll();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>Retake</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.btn, { flex: 1, backgroundColor: '#DC2626' }]}
                      onPress={async () => {
                        await apiRequest(`/api/founder/verifications/${v.id}/decision`, {
                          method: 'POST',
                          body: { decision: 'rejected', reason: rejectReason || 'ID did not match profile' },
                        });
                        setBanner(`Rejected ${v.user?.name}.`);
                        loadAll();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>Reject</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        )}

        {/* TAB 2: ACCOUNT REPORTS & REPORTED MESSAGES ONLY */}
        {tab === 'reports' && (
          <View style={{ gap: 14 }}>
            <Text style={{ fontWeight: '900', color: theme.text, fontSize: 16 }}>
              Suspected Outsider / Account Reports ({accountReports.length})
            </Text>
            {accountReports.map((r) => (
              <View key={r.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 6 }]}>
                <Text style={{ fontWeight: '900', color: theme.text }}>
                  Reported: {r.reported_user?.name} ({r.reported_user?.email}) · {r.status.toUpperCase()}
                </Text>
                <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>
                  Reason: {r.reason} — {r.details || 'No extra details'}
                </Text>
                {r.status === 'open' && (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                    <TouchableOpacity
                      style={[styles.miniBtn, { backgroundColor: '#DC2626' }]}
                      onPress={async () => {
                        await apiRequest(`/api/founder/reports/accounts/${r.id}/resolve`, {
                          method: 'POST',
                          body: { status: 'resolved', disable_reported_user: true, resolution_note: 'Disabled by founder' },
                        });
                        loadAll();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Disable Account</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.miniBtn, { backgroundColor: '#64748B' }]}
                      onPress={async () => {
                        await apiRequest(`/api/founder/reports/accounts/${r.id}/resolve`, {
                          method: 'POST',
                          body: { status: 'dismissed', resolution_note: 'Verified genuine member' },
                        });
                        loadAll();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Dismiss</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))}

            <Text style={{ fontWeight: '900', color: theme.text, fontSize: 16, marginTop: 8 }}>
              Reported Messages ONLY ({messageReports.length}) — Unreported Private Chats Are Never Accessible
            </Text>
            {messageReports.map((m) => (
              <View key={m.id} style={[styles.card, { backgroundColor: theme.card, borderColor: '#EC4899', gap: 6 }]}>
                <Text style={{ fontWeight: '900', color: theme.text }}>
                  [{m.source_type.toUpperCase()}] Sender: {m.reported_sender?.name} · {m.status}
                </Text>
                <Text style={{ color: theme.text, backgroundColor: theme.primarySoft, padding: 10, borderRadius: 10 }}>
                  “{m.message_snapshot_text}”
                </Text>
                {m.status === 'open' && (
                  <TouchableOpacity
                    style={[styles.miniBtn, { backgroundColor: '#059669', alignSelf: 'flex-start' }]}
                    onPress={async () => {
                      await apiRequest(`/api/founder/reports/messages/${m.id}/resolve`, {
                        method: 'POST',
                        body: { status: 'resolved', resolution_note: 'Reviewed by founder' },
                      });
                      loadAll();
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Mark Resolved</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        )}

        {/* TAB 3: APPROVED COLLEGE DOMAINS */}
        {tab === 'domains' && (
          <View style={{ gap: 12 }}>
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
              <Text style={{ fontWeight: '900', color: theme.text }}>Add Approved College Domain</Text>
              <TextInput
                value={newColName}
                onChangeText={setNewColName}
                placeholder="College Name"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={newColDomain}
                  onChangeText={setNewColDomain}
                  placeholder="Domain (e.g. vit.ac.in)"
                  autoCapitalize="none"
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border }]}
                />
                <TextInput
                  value={newColTz}
                  onChangeText={setNewColTz}
                  placeholder="Timezone"
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { width: 130, color: theme.text, borderColor: theme.border }]}
                />
              </View>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: theme.primary }]}
                onPress={async () => {
                  if (!newColName.trim() || !newColDomain.trim()) return;
                  await apiRequest('/api/founder/colleges', {
                    method: 'POST',
                    body: { name: newColName, domain: newColDomain, timezone: newColTz },
                  });
                  setNewColName('');
                  setNewColDomain('');
                  setBanner('Approved college domain added!');
                  loadAll();
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '900' }}>Approve Domain</Text>
              </TouchableOpacity>
            </View>

            {colleges.map((c) => (
              <View key={c.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                <View>
                  <Text style={{ fontWeight: '900', color: theme.text }}>{c.name}</Text>
                  <Text style={{ fontSize: 12, color: theme.primary }}>@{c.domain} · {c.timezone}</Text>
                </View>
                <TouchableOpacity
                  style={[styles.miniBtn, { backgroundColor: c.is_approved ? '#059669' : '#64748B' }]}
                  onPress={async () => {
                    await apiRequest(`/api/founder/colleges/${c.id}`, {
                      method: 'PATCH',
                      body: { is_approved: !c.is_approved },
                    });
                    loadAll();
                  }}
                >
                  <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>{c.is_approved ? 'Approved' : 'Paused'}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        {/* TAB 4: SEARCHABLE DIRECTORY + DISABLE/RESTORE + GRADUATION SWEEP */}
        {tab === 'directory' && (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={userSearch}
                onChangeText={setUserSearch}
                placeholder="Search students & faculty across all colleges..."
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TouchableOpacity
                style={[styles.miniBtn, { backgroundColor: '#7C3AED', justifyContent: 'center' }]}
                onPress={async () => {
                  const res = await apiRequest('/api/founder/graduation/run', { method: 'POST', body: {} });
                  setBanner(`Graduation sweep done: ${res.disabled_count} graduated student(s) disabled.`);
                  loadAll();
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Run Grad Sweep</Text>
              </TouchableOpacity>
            </View>

            {users.map((u) => (
              <View key={u.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '900', color: theme.text }}>
                    {u.name} · {u.role === 'student' ? 'Student' : 'Faculty'}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                    {u.email} · {u.college_name} · ID: {u.verification_status}
                  </Text>
                </View>
                {u.is_disabled ? (
                  <TouchableOpacity
                    style={[styles.miniBtn, { backgroundColor: '#059669' }]}
                    onPress={async () => {
                      await apiRequest(`/api/founder/users/${u.id}/restore`, { method: 'POST' });
                      loadAll();
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Restore</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[styles.miniBtn, { backgroundColor: '#DC2626' }]}
                    onPress={async () => {
                      await apiRequest(`/api/founder/users/${u.id}/disable`, {
                        method: 'POST',
                        body: { reason: 'Disabled from Founder Dashboard' },
                      });
                      loadAll();
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Disable</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}

            <Text style={{ fontWeight: '900', color: theme.text, marginTop: 8 }}>Clubs Overview ({clubs.length})</Text>
            {clubs.map((cl) => (
              <View key={cl.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text style={{ fontWeight: '800', color: theme.text }}>{cl.name}</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>{cl.college_name}</Text>
              </View>
            ))}
          </View>
        )}

        {/* TAB 5: AUDIT LOG & ID IMAGE VIEW LOG */}
        {tab === 'audit' && audit && (
          <View style={{ gap: 12 }}>
            <Text style={{ fontWeight: '900', color: theme.text, fontSize: 15 }}>
              Private ID Image Access Trail ({audit.id_image_access_logs?.length || 0})
            </Text>
            {(audit.id_image_access_logs || []).map((l: any) => (
              <View key={l.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.accent }]}>
                <Text style={{ fontWeight: '800', color: theme.text, fontSize: 13 }}>
                  👁 {l.viewer} viewed {l.target_user}’s {l.image_kind} ({l.context})
                </Text>
                <Text style={{ fontSize: 11, color: theme.textMuted }}>{l.viewed_at}</Text>
              </View>
            ))}

            <Text style={{ fontWeight: '900', color: theme.text, fontSize: 15, marginTop: 8 }}>
              Founder & System Audit Log ({audit.audit_logs?.length || 0})
            </Text>
            {(audit.audit_logs || []).map((a: any) => (
              <View key={a.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text style={{ fontWeight: '800', color: theme.text, fontSize: 13 }}>
                  {a.action} · by {a.actor}
                </Text>
                <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                  {a.target_type} ({a.target_id.slice(0, 8)}) · {a.created_at}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 10, elevation: 4 },
  iconBtn: { padding: 8 },
  kpiRow: { paddingHorizontal: 14, paddingVertical: 10, gap: 10 },
  kpiCard: { minWidth: 96, borderRadius: 16, padding: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 10, elevation: 4 },
  tabRow: { paddingHorizontal: 14, gap: 8, alignItems: 'center' },
  tabPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  body: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  card: { borderRadius: 18, padding: 15, borderWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.12, shadowRadius: 14, elevation: 5 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13.5 },
  btn: { paddingVertical: 11, borderRadius: 12, alignItems: 'center' },
  miniBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  idPreview: { flex: 1, height: 148, borderRadius: 14, backgroundColor: '#0F172A', borderWidth: 1, borderColor: 'rgba(217, 160, 52, 0.35)' },
});
