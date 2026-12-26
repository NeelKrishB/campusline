import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest, formatCollegeTime, formatRupees, getApiBaseUrl, getAccessToken } from '../api/client';
import { AuthImage } from '../components/AuthImage';
import { ParachuteBookingOverlay } from '../components/art/ParachuteBookingOverlay';
import { PaymentOrderPayload, RazorpayCheckoutModal } from '../components/RazorpayCheckoutModal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

interface Props {
  eventId: string | null;
  onClose: () => void;
  onOpenTeammates: (eventId: string) => void;
  onOpenWallet: () => void;
  onChanged: () => void;
}

export const EventDetailModal: React.FC<Props> = ({
  eventId,
  onClose,
  onOpenTeammates,
  onOpenWallet,
  onChanged,
}) => {
  const { theme } = useTheme();
  const { user } = useAuth();
  const [ev, setEv] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'details' | 'sheet' | 'scanner' | 'ledger'>('details');

  // Registration state
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  // Payment & Parachute animation state
  const [checkoutOrder, setCheckoutOrder] = useState<PaymentOrderPayload | null>(null);
  const [holdUntil, setHoldUntil] = useState<string | null>(null);
  const [showParachute, setShowParachute] = useState(false);

  // Host Sheet & Versions
  const [sheet, setSheet] = useState<any>(null);
  const [versions, setVersions] = useState<any[]>([]);
  const [manualName, setManualName] = useState('');
  const [manualRegNo, setManualRegNo] = useState('');
  const [blockSeatsVal, setBlockSeatsVal] = useState('0');
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState('');

  // QR Scanner & OD Sheet
  const [qrInput, setQrInput] = useState('');
  const [scanPreview, setScanPreview] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [manualQuery, setManualQuery] = useState('');
  const [manualResults, setManualResults] = useState<any[]>([]);
  const [odSheet, setOdSheet] = useState<any>(null);

  // Ledger & Host Controls
  const [ledger, setLedger] = useState<any>(null);

  const loadEvent = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    try {
      const data = await apiRequest(`/api/events/${eventId}`);
      setEv(data);
      setBlockSeatsVal(String(data.seats?.blocked_seats ?? 0));
    } catch (e: any) {
      setBanner({ kind: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    if (eventId) {
      setTab('details');
      setBanner(null);
      setAcceptedTerms(false);
      loadEvent();
    }
  }, [eventId, loadEvent]);

  const loadHostTab = async (nextTab: 'sheet' | 'scanner' | 'ledger') => {
    setTab(nextTab);
    if (!eventId) return;
    try {
      if (nextTab === 'sheet') {
        const [s, v] = await Promise.all([
          apiRequest(`/api/events/${eventId}/sheet`),
          apiRequest(`/api/events/${eventId}/sheet/versions`),
        ]);
        setSheet(s);
        setVersions(v);
      } else if (nextTab === 'scanner') {
        const [od, m] = await Promise.all([
          apiRequest(`/api/events/${eventId}/od-sheet`),
          apiRequest(`/api/events/${eventId}/scan/manual-search?q=`),
        ]);
        setOdSheet(od);
        setManualResults(m);
      } else if (nextTab === 'ledger') {
        const l = await apiRequest(`/api/events/${eventId}/ledger`);
        setLedger(l);
      }
    } catch (e: any) {
      setBanner({ kind: 'error', text: e.message });
    }
  };

  const handleRegister = async () => {
    if (!ev) return;
    setBanner(null);
    if (!acceptedTerms) {
      setBanner({ kind: 'error', text: 'Please read and accept the cancellation & refund terms first.' });
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest(`/api/events/${ev.id}/register`, {
        method: 'POST',
        body: { accepted_terms: true, form_answers: answers },
      });
      if (res.confirmed) {
        // Free event confirmed on server -> launch signature 3.6s Parachute Booking Confirmation!
        setShowParachute(true);
        await loadEvent();
        onChanged();
      } else if (res.payment_required && res.payment) {
        setHoldUntil(res.hold_expires_at);
        setCheckoutOrder(res.payment);
      }
    } catch (e: any) {
      setBanner({ kind: 'error', text: e.message || 'Registration failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleJoinWaitlist = async () => {
    if (!ev) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await apiRequest(`/api/events/${ev.id}/waitlist/join`, { method: 'POST' });
      // Waitlist shows simple clean confirmation — NO parachute jump!
      setBanner({ kind: 'ok', text: `You're on the waitlist (Position #${res.position}). No payment required until a seat opens.` });
      await loadEvent();
      onChanged();
    } catch (e: any) {
      setBanner({ kind: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleRespondWaitlist = async (decision: 'accept' | 'decline') => {
    if (!ev?.my_waitlist) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await apiRequest(`/api/waitlist/${ev.my_waitlist.id}/respond`, {
        method: 'POST',
        body: { decision, accepted_terms: true, form_answers: answers },
      });
      if (decision === 'accept' && res.confirmed) {
        setShowParachute(true);
      } else if (decision === 'accept' && res.payment_required) {
        setHoldUntil(res.hold_expires_at);
        setCheckoutOrder(res.payment);
      } else {
        setBanner({ kind: 'ok', text: 'Waitlist offer declined — offered to the next student in line.' });
      }
      await loadEvent();
      onChanged();
    } catch (e: any) {
      setBanner({ kind: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelMyReg = async () => {
    if (!ev?.my_registration) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await apiRequest(`/api/registrations/${ev.my_registration.id}/cancel`, { method: 'POST' });
      setBanner({
        kind: 'ok',
        text: `Registration cancelled (${res.refund_status === 'refunded' ? `Refund ${res.refund_id} initiated` : res.refund_status}).`,
      });
      await loadEvent();
      onChanged();
    } catch (e: any) {
      setBanner({ kind: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleExportDownload = async (endpoint: string) => {
    const token = await getAccessToken();
    if (Platform.OS === 'web') {
      const res = await fetch(`${getApiBaseUrl()}${endpoint}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = endpoint.includes('xlsx') ? 'campusline_export.xlsx' : 'campusline_export.csv';
      a.click();
    } else {
      Linking.openURL(`${getApiBaseUrl()}${endpoint}`);
    }
  };

  if (!eventId) return null;

  return (
    <Modal visible={Boolean(eventId)} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={onClose} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, fontWeight: '900', color: ev?.club_accent_color || theme.primary }}>
              {ev?.club_name?.toUpperCase() || 'EVENT'}
            </Text>
            <Text style={{ fontSize: 17, fontWeight: '900', color: theme.text }} numberOfLines={1}>
              {ev?.title || 'Loading...'}
            </Text>
          </View>
        </View>

        {/* Host Sub-Tabs if user is Coordinator or Advisor of this club */}
        {ev && (ev.can_manage || ev.my_club_role === 'advisor') && (
          <View style={[styles.subTabRow, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
            {[
              { k: 'details', l: 'Details' },
              { k: 'sheet', l: 'Sheet & Versions' },
              { k: 'scanner', l: 'QR & OD' },
              { k: 'ledger', l: 'Ledger' },
            ].map((t) => (
              <TouchableOpacity
                key={t.k}
                onPress={() => (t.k === 'details' ? setTab('details') : loadHostTab(t.k as any))}
                style={[styles.subTab, tab === t.k && { borderBottomColor: theme.primary, borderBottomWidth: 2.5 }]}
              >
                <Text style={{ fontWeight: '800', fontSize: 12.5, color: tab === t.k ? theme.primary : theme.textMuted }}>
                  {t.l}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {loading || !ev ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={theme.primary} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.body}>
            {banner && (
              <View
                style={[
                  styles.banner,
                  { backgroundColor: banner.kind === 'error' ? 'rgba(220,38,38,0.13)' : 'rgba(5,150,105,0.14)' },
                ]}
              >
                <Text style={{ color: banner.kind === 'error' ? '#DC2626' : '#059669', fontWeight: '800', fontSize: 13 }}>
                  {banner.text}
                </Text>
              </View>
            )}

            {/* TAB 1: EVENT DETAILS & REGISTRATION */}
            {tab === 'details' && (
              <View style={{ gap: 14 }}>
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    {(ev.tags || []).map((t: string) => (
                      <View key={t} style={[styles.tagChip, { backgroundColor: theme.primarySoft }]}>
                        <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 11 }}>{t}</Text>
                      </View>
                    ))}
                    {ev.od_enabled && (
                      <View style={[styles.tagChip, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                        <Text style={{ color: '#059669', fontWeight: '800', fontSize: 11 }}>OD + Signed QR</Text>
                      </View>
                    )}
                    <View style={[styles.tagChip, { backgroundColor: 'rgba(245,158,11,0.16)' }]}>
                      <Text style={{ color: '#D97706', fontWeight: '800', fontSize: 11 }}>
                        {ev.participation_type === 'team'
                          ? `Team (${ev.team_min_size}-${ev.team_max_size}) · ${ev.team_payment_mode === 'leader_pays' ? 'Leader Pays' : 'Per Member'}`
                          : 'Individual'}
                      </Text>
                    </View>
                  </View>

                  <Text style={{ color: theme.text, fontSize: 14, lineHeight: 21 }}>{ev.description}</Text>

                  <View style={styles.metaGrid}>
                    <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>
                      🕒 {formatCollegeTime(ev.start_at, ev.college_timezone, 'full')}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>📍 {ev.venue}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>
                      🎟 {formatRupees(ev.effective_fee_paise)} · {ev.seats.available_seats} of {ev.seats.usable_seats} seats open
                      {ev.seats.held_seats > 0 ? ` (${ev.seats.held_seats} payment in progress)` : ''}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                      ⏳ Reg closes: {formatCollegeTime(ev.reg_close_at, ev.college_timezone)}
                    </Text>
                  </View>

                  {/* Host-defined Key Dates */}
                  {ev.key_dates?.length > 0 && (
                    <View style={[styles.keyDatesBox, { borderColor: theme.border }]}>
                      <Text style={{ fontWeight: '900', fontSize: 12, color: theme.accent, marginBottom: 6 }}>
                        KEY DATES & MILESTONES
                      </Text>
                      {ev.key_dates.map((kd: any, idx: number) => (
                        <Text key={idx} style={{ fontSize: 12.5, color: theme.text, marginBottom: 3 }}>
                          • {kd.label}: {formatCollegeTime(kd.date, ev.college_timezone)} {kd.note ? `(${kd.note})` : ''}
                        </Text>
                      ))}
                    </View>
                  )}
                </View>

                {/* Look for Teammates (Students ONLY — never shown to faculty/management!) */}
                {ev.participation_type === 'team' && user?.role === 'student' && (
                  <TouchableOpacity
                    onPress={() => onOpenTeammates(ev.id)}
                    style={[styles.teammateBanner, { backgroundColor: '#7C3AED' }]}
                  >
                    <Ionicons name="people" size={22} color="#FFF" />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 15 }}>Look for Teammates</Text>
                      <Text style={{ color: '#EDE9FE', fontSize: 12 }}>
                        Find squad members ({ev.team_min_size}–{ev.team_max_size} per team), send requests & join instantly
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={20} color="#FFF" />
                  </TouchableOpacity>
                )}

                {/* External Registration Link Option */}
                {ev.external_reg_url ? (
                  <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.primary }]}>
                    <Text style={{ fontWeight: '800', color: theme.text, marginBottom: 6 }}>External Registration Portal</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12.5, marginBottom: 12 }}>
                      This event collects registrations on an external website.
                    </Text>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                      onPress={() => Linking.openURL(ev.external_reg_url)}
                    >
                      <Text style={styles.primaryBtnText}>Open External Link</Text>
                    </TouchableOpacity>
                  </View>
                ) : user?.role === 'student' ? (
                  /* Student Registration / Cancellation / Waitlist Panel */
                  <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                    {ev.my_registration?.status === 'confirmed' ? (
                      <View style={{ gap: 10 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Ionicons name="checkmark-circle" size={24} color="#059669" />
                          <Text style={{ fontSize: 17, fontWeight: '900', color: '#059669' }}>You’re Registered!</Text>
                        </View>
                        <TouchableOpacity
                          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                          onPress={() => {
                            onClose();
                            onOpenWallet();
                          }}
                        >
                          <Text style={styles.primaryBtnText}>Open Ticket in Wallet</Text>
                        </TouchableOpacity>
                        {ev.terms.student_can_cancel && (
                          <TouchableOpacity
                            style={[styles.outlineBtn, { borderColor: theme.danger }]}
                            onPress={handleCancelMyReg}
                            disabled={busy}
                          >
                            <Text style={{ color: theme.danger, fontWeight: '800' }}>
                              Cancel Registration ({ev.terms.student_cancel_refundable ? 'Refundable' : 'Non-Refundable'})
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ) : ev.my_waitlist?.status === 'offered' ? (
                      <View style={{ gap: 10 }}>
                        <Text style={{ fontSize: 16, fontWeight: '900', color: '#059669' }}>
                          Seat Offered to You from Waitlist!
                        </Text>
                        <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>
                          Offer expires at {formatCollegeTime(ev.my_waitlist.offer_expires_at, ev.college_timezone)}.
                        </Text>
                        <View style={{ flexDirection: 'row', gap: 10 }}>
                          <TouchableOpacity
                            style={[styles.primaryBtn, { flex: 1, backgroundColor: '#059669' }]}
                            onPress={() => handleRespondWaitlist('accept')}
                            disabled={busy}
                          >
                            <Text style={styles.primaryBtnText}>Accept Seat</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.outlineBtn, { flex: 1, borderColor: theme.danger }]}
                            onPress={() => handleRespondWaitlist('decline')}
                            disabled={busy}
                          >
                            <Text style={{ color: theme.danger, fontWeight: '800' }}>Decline</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : (
                      <View style={{ gap: 12 }}>
                        {/* Custom Registration Form Questions */}
                        {(ev.custom_form_schema || []).map((q: any) => (
                          <View key={q.key}>
                            <Text style={{ fontWeight: '700', fontSize: 12.5, color: theme.text, marginBottom: 4 }}>
                              {q.label} {q.required ? '*' : ''}
                            </Text>
                            <TextInput
                              value={answers[q.key] || ''}
                              onChangeText={(txt) => setAnswers((p) => ({ ...p, [q.key]: txt }))}
                              placeholder="Your answer..."
                              placeholderTextColor={theme.textMuted}
                              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                            />
                          </View>
                        ))}

                        {/* Cancellation & Refund Terms + Non-Refundable Warning */}
                        <View style={[styles.termsBox, { borderColor: ev.terms.host_cancel_refundable ? theme.border : '#DC2626' }]}>
                          <Text style={{ fontWeight: '900', fontSize: 12, color: theme.text, marginBottom: 4 }}>
                            CANCELLATION & REFUND TERMS
                          </Text>
                          <Text style={{ fontSize: 12, color: theme.textMuted }}>
                            • Student cancellation: {ev.terms.student_can_cancel ? (ev.terms.student_cancel_refundable ? 'Allowed (Refundable)' : 'Allowed (Non-refundable)') : 'Not allowed'}
                          </Text>
                          <Text style={{ fontSize: 12, color: theme.textMuted }}>
                            • Host cancellation: {ev.terms.host_cancel_refundable ? 'Full automatic refund' : 'NON-REFUNDABLE'}
                          </Text>
                          {!ev.terms.host_cancel_refundable && (
                            <View style={styles.nonRefundWarn}>
                              <Ionicons name="warning" size={16} color="#DC2626" />
                              <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800', flex: 1 }}>
                                Warning: Host cancellations for this event are NON-REFUNDABLE.
                              </Text>
                            </View>
                          )}
                        </View>

                        <TouchableOpacity
                          onPress={() => setAcceptedTerms((v) => !v)}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
                        >
                          <Ionicons
                            name={acceptedTerms ? 'checkbox' : 'square-outline'}
                            size={22}
                            color={acceptedTerms ? theme.primary : theme.textMuted}
                          />
                          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700', flex: 1 }}>
                            I have read and accept these cancellation & refund terms
                          </Text>
                        </TouchableOpacity>

                        {ev.seats.available_seats > 0 ? (
                          <TouchableOpacity
                            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                            onPress={handleRegister}
                            disabled={busy}
                          >
                            {busy ? (
                              <ActivityIndicator color="#FFF" />
                            ) : (
                              <Text style={styles.primaryBtnText}>
                                {ev.effective_fee_paise > 0
                                  ? `Proceed to Pay ${formatRupees(ev.effective_fee_paise)}`
                                  : 'Confirm Free Registration'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        ) : ev.waitlist_enabled ? (
                          <TouchableOpacity
                            style={[styles.primaryBtn, { backgroundColor: '#EC4899' }]}
                            onPress={handleJoinWaitlist}
                            disabled={busy}
                          >
                            <Text style={styles.primaryBtnText}>
                              {ev.my_waitlist ? `On Waitlist (#${ev.my_waitlist.position})` : 'Join Waitlist (No Payment Now)'}
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <Text style={{ color: theme.danger, fontWeight: '800', textAlign: 'center' }}>Seats Full</Text>
                        )}
                      </View>
                    )}
                  </View>
                ) : null}

                {/* Host Quick Actions (Cancel Event / Payment Override) */}
                {ev.can_manage && (
                  <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                    <Text style={{ fontWeight: '900', color: theme.text }}>Coordinator Event Controls</Text>
                    {ev.my_club_role === 'faculty_coordinator' && ev.fee_paise > 0 && (
                      <TouchableOpacity
                        style={[styles.outlineBtn, { borderColor: theme.primary }]}
                        onPress={async () => {
                          await apiRequest(`/api/events/${ev.id}`, {
                            method: 'PATCH',
                            body: { payment_override_enabled: ev.payment_override_enabled === true ? false : true },
                          });
                          loadEvent();
                          onChanged();
                        }}
                      >
                        <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 13 }}>
                          Faculty Payment Override: {ev.payment_override_enabled === true ? 'Enabled (Paid)' : 'Default / Disabled'}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {ev.status === 'published' && (
                      <TouchableOpacity
                        style={[styles.outlineBtn, { borderColor: theme.danger }]}
                        onPress={async () => {
                          await apiRequest(`/api/events/${ev.id}/cancel`, {
                            method: 'POST',
                            body: { reason: 'Cancelled by club coordinator' },
                          });
                          loadEvent();
                          onChanged();
                        }}
                      >
                        <Text style={{ color: theme.danger, fontWeight: '800', fontSize: 13 }}>
                          Cancel Event & Notify All Registered/Waitlisted
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            )}

            {/* TAB 2: EDITABLE VERSIONED REGISTRATION SHEET */}
            {tab === 'sheet' && (
              <View style={{ gap: 14 }}>
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontWeight: '900', fontSize: 16, color: theme.text }}>
                      Registration Sheet ({sheet?.rows?.length || 0})
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        onPress={() => handleExportDownload(`/api/events/${ev.id}/sheet/export?format=csv`)}
                        style={[styles.miniBtn, { backgroundColor: theme.primary }]}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>CSV</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleExportDownload(`/api/events/${ev.id}/sheet/export?format=xlsx`)}
                        style={[styles.miniBtn, { backgroundColor: '#059669' }]}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Excel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {sheet?.can_edit && (
                    <>
                      {/* Block/Unblock Seats */}
                      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                        <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '700' }}>Blocked Seats:</Text>
                        <TextInput
                          value={blockSeatsVal}
                          onChangeText={setBlockSeatsVal}
                          keyboardType="number-pad"
                          style={[styles.input, { width: 70, paddingVertical: 6, color: theme.text, borderColor: theme.border }]}
                        />
                        <TouchableOpacity
                          style={[styles.miniBtn, { backgroundColor: theme.accent }]}
                          onPress={async () => {
                            try {
                              await apiRequest(`/api/events/${ev.id}/seats/block`, {
                                method: 'PATCH',
                                body: { blocked_seats: parseInt(blockSeatsVal, 10) || 0 },
                              });
                              loadHostTab('sheet');
                              loadEvent();
                            } catch (e: any) {
                              setBanner({ kind: 'error', text: e.message });
                            }
                          }}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Update Block</Text>
                        </TouchableOpacity>
                      </View>

                      {/* Add External Registration */}
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TextInput
                          value={manualName}
                          onChangeText={setManualName}
                          placeholder="External Attendee Name"
                          placeholderTextColor={theme.textMuted}
                          style={[styles.input, { flex: 1, paddingVertical: 8, color: theme.text, borderColor: theme.border }]}
                        />
                        <TextInput
                          value={manualRegNo}
                          onChangeText={setManualRegNo}
                          placeholder="Reg No"
                          placeholderTextColor={theme.textMuted}
                          style={[styles.input, { width: 100, paddingVertical: 8, color: theme.text, borderColor: theme.border }]}
                        />
                        <TouchableOpacity
                          style={[styles.miniBtn, { backgroundColor: '#059669', justifyContent: 'center' }]}
                          onPress={async () => {
                            if (!manualName.trim()) return;
                            try {
                              await apiRequest(`/api/events/${ev.id}/sheet/manual`, {
                                method: 'POST',
                                body: { name: manualName, reg_number: manualRegNo || undefined },
                              });
                              setManualName('');
                              setManualRegNo('');
                              loadHostTab('sheet');
                            } catch (e: any) {
                              setBanner({ kind: 'error', text: e.message });
                            }
                          }}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>+ Add</Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  )}

                  {/* Rows Table */}
                  {(sheet?.rows || []).map((row: any) => (
                    <View key={row.registration_id} style={[styles.sheetRow, { borderColor: theme.border }]}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontWeight: '800', color: theme.text }}>
                          {row.name} {row.reg_number ? `(${row.reg_number})` : ''}
                        </Text>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: theme.primary }}>
                          {row.status} · {row.payment_status}
                        </Text>
                      </View>
                      {editingRowId === row.registration_id ? (
                        <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                          <TextInput
                            value={editingNote}
                            onChangeText={setEditingNote}
                            placeholder="Host note..."
                            placeholderTextColor={theme.textMuted}
                            style={[styles.input, { flex: 1, paddingVertical: 6, color: theme.text, borderColor: theme.border }]}
                          />
                          <TouchableOpacity
                            style={[styles.miniBtn, { backgroundColor: theme.primary, justifyContent: 'center' }]}
                            onPress={async () => {
                              await apiRequest(`/api/events/${ev.id}/sheet/rows/${row.registration_id}`, {
                                method: 'PATCH',
                                body: { host_notes: editingNote },
                              });
                              setEditingRowId(null);
                              loadHostTab('sheet');
                            }}
                          >
                            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Save</Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                          <Text style={{ fontSize: 12, color: theme.textMuted }}>
                            Notes: {row.host_notes || '—'} · OD: {row.attendance_sessions?.join(', ') || 'Pending'}
                          </Text>
                          {sheet?.can_edit && (
                            <TouchableOpacity
                              onPress={() => {
                                setEditingRowId(row.registration_id);
                                setEditingNote(row.host_notes || '');
                              }}
                            >
                              <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12 }}>Edit</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  ))}
                </View>

                {/* Sheet Version History & Safe Restore */}
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                  <Text style={{ fontWeight: '900', fontSize: 15, color: theme.text }}>
                    Version History (Safe Restore Never Erases Payments/OD)
                  </Text>
                  {versions.map((v) => (
                    <View key={v.id} style={[styles.sheetRow, { borderColor: theme.border }]}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontWeight: '800', color: theme.text }}>
                          v{v.version_number} · {v.edited_by}
                        </Text>
                        {sheet?.can_edit && (
                          <TouchableOpacity
                            style={[styles.miniBtn, { backgroundColor: theme.primarySoft }]}
                            onPress={async () => {
                              const r = await apiRequest(`/api/events/${ev.id}/sheet/versions/${v.id}/restore`, {
                                method: 'POST',
                              });
                              setBanner({
                                kind: 'ok',
                                text: `Restored v${v.version_number} as new v${r.new_version_number} (${r.protected_records_count} payment/OD records preserved).`,
                              });
                              loadHostTab('sheet');
                            }}
                          >
                            <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 11 }}>Restore</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      <Text style={{ fontSize: 12, color: theme.textMuted }}>{v.diff_summary}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* TAB 3: QR SCANNER, DEAD-PHONE MANUAL CHECK-IN & OD EXPORT */}
            {tab === 'scanner' && (
              <View style={{ gap: 14 }}>
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                  <Text style={{ fontWeight: '900', fontSize: 16, color: theme.text }}>Verify Signed Ticket QR</Text>
                  <TextInput
                    value={qrInput}
                    onChangeText={setQrInput}
                    placeholder="Paste or scan CL1... ticket QR code"
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  />
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                    onPress={async () => {
                      const prev = await apiRequest(`/api/events/${ev.id}/scan/preview`, {
                        method: 'POST',
                        body: { qr_payload: qrInput },
                      });
                      setScanPreview(prev);
                    }}
                  >
                    <Text style={styles.primaryBtnText}>Verify Ticket & Show College ID</Text>
                  </TouchableOpacity>

                  {scanPreview && (
                    <View style={[styles.termsBox, { borderColor: scanPreview.scan_status === 'valid_ready' ? '#059669' : '#DC2626' }]}>
                      {scanPreview.id_card_image_url && (
                        <AuthImage
                          path={scanPreview.id_card_image_url}
                          style={{ width: '100%', height: 150, borderRadius: 12, marginBottom: 8 }}
                          resizeMode="cover"
                        />
                      )}
                      <Text style={{ fontWeight: '900', color: scanPreview.scan_status === 'valid_ready' ? '#059669' : '#DC2626' }}>
                        {scanPreview.scan_status.toUpperCase()} — {scanPreview.message}
                      </Text>
                      {scanPreview.participant && (
                        <Text style={{ color: theme.text, marginTop: 6, fontWeight: '700' }}>
                          {scanPreview.participant.name} · {scanPreview.participant.reg_number} ({scanPreview.participant.stream})
                        </Text>
                      )}
                      {scanPreview.scan_status === 'valid_ready' && (
                        <View style={{ gap: 8, marginTop: 10 }}>
                          <TextInput
                            value={rejectReason}
                            onChangeText={setRejectReason}
                            placeholder="Reason (required only if rejecting)"
                            placeholderTextColor={theme.textMuted}
                            style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                          />
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <TouchableOpacity
                              style={[styles.primaryBtn, { flex: 1, backgroundColor: '#059669' }]}
                              onPress={async () => {
                                try {
                                  await apiRequest(`/api/events/${ev.id}/scan/decide`, {
                                    method: 'POST',
                                    body: { registration_id: scanPreview.registration_id, decision: 'accepted', scan_method: 'qr' },
                                  });
                                  setBanner({ kind: 'ok', text: 'Accepted and added to OD sheet!' });
                                  setScanPreview(null);
                                  loadHostTab('scanner');
                                } catch (e: any) {
                                  setBanner({ kind: 'error', text: e.message });
                                }
                              }}
                            >
                              <Text style={styles.primaryBtnText}>Accept & Grant OD</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.outlineBtn, { flex: 1, borderColor: theme.danger }]}
                              onPress={async () => {
                                try {
                                  await apiRequest(`/api/events/${ev.id}/scan/decide`, {
                                    method: 'POST',
                                    body: {
                                      registration_id: scanPreview.registration_id,
                                      decision: 'rejected',
                                      reject_reason: rejectReason || 'ID mismatch',
                                      scan_method: 'qr',
                                    },
                                  });
                                  setBanner({ kind: 'ok', text: 'Ticket rejected.' });
                                  setScanPreview(null);
                                } catch (e: any) {
                                  setBanner({ kind: 'error', text: e.message });
                                }
                              }}
                            >
                              <Text style={{ color: theme.danger, fontWeight: '800' }}>Reject</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </View>
                  )}
                </View>

                {/* Manual Search (Dead Phone Fallback) */}
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                  <Text style={{ fontWeight: '900', color: theme.text }}>Manual Check-In (Dead Phone Fallback)</Text>
                  <TextInput
                    value={manualQuery}
                    onChangeText={async (txt) => {
                      setManualQuery(txt);
                      const res = await apiRequest(`/api/events/${ev.id}/scan/manual-search?q=${encodeURIComponent(txt)}`);
                      setManualResults(res);
                    }}
                    placeholder="Search student name or reg number..."
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />
                  {manualResults.map((r) => (
                    <View key={r.registration_id} style={[styles.sheetRow, { borderColor: theme.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                      <View>
                        <Text style={{ fontWeight: '800', color: theme.text }}>{r.name}</Text>
                        <Text style={{ fontSize: 12, color: theme.textMuted }}>{r.reg_number} · {r.stream}</Text>
                      </View>
                      {r.already_checked_in ? (
                        <Text style={{ color: '#059669', fontWeight: '800', fontSize: 12 }}>OD Granted ✓</Text>
                      ) : (
                        <TouchableOpacity
                          style={[styles.miniBtn, { backgroundColor: '#059669' }]}
                          onPress={async () => {
                            await apiRequest(`/api/events/${ev.id}/scan/decide`, {
                              method: 'POST',
                              body: { registration_id: r.registration_id, decision: 'accepted', scan_method: 'manual' },
                            });
                            loadHostTab('scanner');
                          }}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Accept</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ))}
                </View>

                {/* OD Sheet Export */}
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontWeight: '900', color: theme.text }}>OD Sheet ({odSheet?.rows?.length || 0})</Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={[styles.miniBtn, { backgroundColor: theme.primary }]}
                        onPress={() => handleExportDownload(`/api/events/${ev.id}/od-sheet/export?format=csv`)}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Export CSV</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.miniBtn, { backgroundColor: '#059669' }]}
                        onPress={() => handleExportDownload(`/api/events/${ev.id}/od-sheet/export?format=xlsx`)}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Export Excel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                  {(odSheet?.rows || []).map((row: any) => (
                    <Text key={row.attendance_id} style={{ fontSize: 12.5, color: theme.textMuted }}>
                      • {row.name} ({row.reg_number}, {row.stream} {row.class_section}) — {row.date} {row.time}
                    </Text>
                  ))}
                </View>
              </View>
            )}

            {/* TAB 4: PER-EVENT PAYMENT LEDGER */}
            {tab === 'ledger' && ledger && (
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                <Text style={{ fontWeight: '900', fontSize: 16, color: theme.text }}>Per-Event Financial Ledger</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>
                  Payee: {ledger.payee_name || 'Club Treasury'} ({ledger.payee_details || 'Not set'})
                </Text>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={[styles.statMini, { backgroundColor: theme.primarySoft }]}>
                    <Text style={{ fontSize: 11, color: theme.textMuted }}>Gross</Text>
                    <Text style={{ fontSize: 16, fontWeight: '900', color: theme.text }}>{formatRupees(ledger.gross_paise)}</Text>
                  </View>
                  <View style={[styles.statMini, { backgroundColor: 'rgba(220,38,38,0.12)' }]}>
                    <Text style={{ fontSize: 11, color: theme.textMuted }}>Refunded</Text>
                    <Text style={{ fontSize: 16, fontWeight: '900', color: '#DC2626' }}>{formatRupees(ledger.refunded_paise)}</Text>
                  </View>
                  <View style={[styles.statMini, { backgroundColor: 'rgba(5,150,105,0.14)' }]}>
                    <Text style={{ fontSize: 11, color: theme.textMuted }}>Net</Text>
                    <Text style={{ fontSize: 16, fontWeight: '900', color: '#059669' }}>{formatRupees(ledger.net_paise)}</Text>
                  </View>
                </View>
                {(ledger.transactions || []).map((tx: any) => (
                  <View key={tx.id} style={[styles.sheetRow, { borderColor: theme.border }]}>
                    <Text style={{ fontWeight: '800', color: theme.text }}>
                      {tx.user_name} · {formatRupees(tx.amount_paise)}
                    </Text>
                    <Text style={{ fontSize: 12, color: theme.textMuted }}>
                      {tx.status} · Order {tx.order_id} {tx.refund_id ? `· Refund ${tx.refund_id}` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        )}

        {/* Razorpay Test Checkout Modal */}
        <RazorpayCheckoutModal
          visible={Boolean(checkoutOrder)}
          payment={checkoutOrder}
          holdExpiresAt={holdUntil}
          onClose={() => setCheckoutOrder(null)}
          onSuccess={async () => {
            setCheckoutOrder(null);
            setShowParachute(true);
            await loadEvent();
            onChanged();
          }}
          onFailure={(msg) => {
            setCheckoutOrder(null);
            // NO parachute jump on failed payment — show Retry!
            setBanner({ kind: 'error', text: msg });
            loadEvent();
            onChanged();
          }}
        />

        {/* Signature 3.6s Parachute Booking Confirmation Animation */}
        <ParachuteBookingOverlay
          visible={showParachute}
          isDark={theme.isDark}
          eventTitle={ev?.title || ''}
          clubName={ev?.club_name || ''}
          qrEnabled={Boolean(ev?.qr_enabled || ev?.od_enabled)}
          onFinish={() => {
            setShowParachute(false);
            onClose();
            onOpenWallet();
          }}
        />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 10, elevation: 4 },
  backBtn: { padding: 4 },
  subTabRow: { flexDirection: 'row', borderBottomWidth: 1, paddingHorizontal: 8 },
  subTab: { flex: 1, paddingVertical: 11, alignItems: 'center' },
  body: { padding: 16, paddingBottom: 48, maxWidth: 680, width: '100%', alignSelf: 'center' },
  card: { borderRadius: 22, padding: 17, borderWidth: 1.2, shadowColor: '#020617', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.14, shadowRadius: 16, elevation: 6 },
  tagChip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  metaGrid: { marginTop: 12, gap: 6 },
  keyDatesBox: { marginTop: 14, paddingTop: 12, borderTopWidth: 1 },
  teammateBanner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 22, shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.16, shadowRadius: 14, elevation: 6 },
  termsBox: { borderWidth: 1.5, borderRadius: 14, padding: 12, gap: 4 },
  nonRefundWarn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6, backgroundColor: 'rgba(220,38,38,0.1)', padding: 8, borderRadius: 10 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13.5 },
  primaryBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  outlineBtn: { borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1.5 },
  banner: { padding: 12, borderRadius: 14, marginBottom: 12 },
  miniBtn: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 10 },
  sheetRow: { borderTopWidth: 1, paddingTop: 10, marginTop: 4 },
  statMini: { flex: 1, padding: 10, borderRadius: 12, alignItems: 'center' },
});
