import React, { useEffect, useState } from 'react';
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
import { useTheme } from '../theme/ThemeContext';

interface Props {
  visible: boolean;
  defaultClubId?: string | null;
  onClose: () => void;
  onCreated: () => void;
}

export const CreateEventModal: React.FC<Props> = ({ visible, defaultClubId, onClose, onCreated }) => {
  const { theme } = useTheme();
  const [myClubs, setMyClubs] = useState<any[]>([]);
  const [clubId, setClubId] = useState(defaultClubId || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [venue, setVenue] = useState('Main Auditorium');
  const [tag, setTag] = useState('Tech');
  const [partType, setPartType] = useState<'individual' | 'team'>('individual');
  const [teamMin, setTeamMin] = useState('2');
  const [teamMax, setTeamMax] = useState('4');
  const [seats, setSeats] = useState('50');
  const [feeRs, setFeeRs] = useState('0');
  const [payeeName, setPayeeName] = useState('');
  const [payeeDetails, setPayeeDetails] = useState('');
  const [odEnabled, setOdEnabled] = useState(true);
  const [qrEnabled, setQrEnabled] = useState(true);
  const [waitlistEnabled, setWaitlistEnabled] = useState(true);
  const [studentCanCancel, setStudentCanCancel] = useState(true);
  const [studentRefund, setStudentRefund] = useState(true);
  const [hostRefund, setHostRefund] = useState(true);
  const [hostAcceptsTerms, setHostAcceptsTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    apiRequest<any[]>('/api/clubs')
      .then((list) => {
        const coordClubs = list.filter((c) => ['faculty_coordinator', 'student_coordinator'].includes(c.my_role));
        setMyClubs(coordClubs);
        if (defaultClubId) setClubId(defaultClubId);
        else if (coordClubs.length > 0) setClubId(coordClubs[0].id);
      })
      .catch(() => {});
  }, [visible, defaultClubId]);

  const submit = async (publishNow: boolean) => {
    setError(null);
    if (!clubId) {
      setError('Only faculty or student coordinators of a club can create events.');
      return;
    }
    if (publishNow && !hostAcceptsTerms) {
      setError('You must accept the cancellation & refund terms before publishing.');
      return;
    }
    setBusy(true);
    try {
      const now = Date.now();
      await apiRequest('/api/events', {
        method: 'POST',
        body: {
          club_id: clubId,
          title,
          description,
          venue,
          tags: [tag],
          start_at: new Date(now + 3 * 86400000).toISOString(),
          end_at: new Date(now + 3 * 86400000 + 3 * 3600000).toISOString(),
          reg_open_at: new Date(now - 3600000).toISOString(),
          reg_close_at: new Date(now + 2 * 86400000).toISOString(),
          participation_type: partType,
          team_min_size: parseInt(teamMin, 10) || 2,
          team_max_size: parseInt(teamMax, 10) || 4,
          total_seats: parseInt(seats, 10) || 50,
          fee_paise: Math.round((parseFloat(feeRs) || 0) * 100),
          payee_name: payeeName || undefined,
          payee_details: payeeDetails || undefined,
          od_enabled: odEnabled,
          qr_enabled: odEnabled ? true : qrEnabled,
          waitlist_enabled: waitlistEnabled,
          student_can_cancel: studentCanCancel,
          student_cancel_refundable: studentRefund,
          host_cancel_refundable: hostRefund,
          terms_accepted_by_host: hostAcceptsTerms,
          publish_now: publishNow,
        },
      });
      setTitle('');
      setDescription('');
      onCreated();
      onClose();
    } catch (e: any) {
      setError(e.message || 'Could not create event');
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={[styles.header, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={onClose}>
            <Ionicons name="close" size={24} color={theme.text} />
          </TouchableOpacity>
          <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text }}>Create Club Event</Text>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {error && <Text style={{ color: '#DC2626', fontWeight: '800' }}>{error}</Text>}

          <Text style={styles.label}>HOST CLUB</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {myClubs.map((c) => (
              <TouchableOpacity
                key={c.id}
                onPress={() => setClubId(c.id)}
                style={[styles.chip, { backgroundColor: clubId === c.id ? theme.primary : theme.card, borderColor: theme.border }]}
              >
                <Text style={{ color: clubId === c.id ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12.5 }}>{c.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Event Title"
            placeholderTextColor={theme.textMuted}
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
          />
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Description"
            multiline
            placeholderTextColor={theme.textMuted}
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card, minHeight: 74 }]}
          />
          <TextInput
            value={venue}
            onChangeText={setVenue}
            placeholder="Venue"
            placeholderTextColor={theme.textMuted}
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
          />

          <Text style={styles.label}>TAG & PARTICIPATION</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {['Tech', 'Cultural', 'Games', 'Others'].map((t) => (
              <TouchableOpacity
                key={t}
                onPress={() => setTag(t)}
                style={[styles.chip, { backgroundColor: tag === t ? theme.primary : theme.card, borderColor: theme.border }]}
              >
                <Text style={{ color: tag === t ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12 }}>{t}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['individual', 'team'] as const).map((p) => (
              <TouchableOpacity
                key={p}
                onPress={() => setPartType(p)}
                style={[styles.chip, { flex: 1, alignItems: 'center', backgroundColor: partType === p ? theme.accent : theme.card, borderColor: theme.border }]}
              >
                <Text style={{ color: partType === p ? '#FFF' : theme.text, fontWeight: '800' }}>{p.toUpperCase()}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {partType === 'team' && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={teamMin}
                onChangeText={setTeamMin}
                placeholder="Min Team"
                keyboardType="number-pad"
                style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TextInput
                value={teamMax}
                onChangeText={setTeamMax}
                placeholder="Max Team"
                keyboardType="number-pad"
                style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
            </View>
          )}

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={seats}
              onChangeText={setSeats}
              placeholder="Total Seats"
              keyboardType="number-pad"
              style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
            <TextInput
              value={feeRs}
              onChangeText={setFeeRs}
              placeholder="Fee (INR, 0 = Free)"
              keyboardType="decimal-pad"
              style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
          </View>

          {parseFloat(feeRs) > 0 && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={payeeName}
                onChangeText={setPayeeName}
                placeholder="Payee Name"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <TextInput
                value={payeeDetails}
                onChangeText={setPayeeDetails}
                placeholder="Payee UPI / Account"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { flex: 1, color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
            </View>
          )}

          <View style={[styles.switchCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.sRow}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>OD Enabled (forces QR On)</Text>
              <Switch value={odEnabled} onValueChange={(v) => { setOdEnabled(v); if (v) setQrEnabled(true); }} />
            </View>
            <View style={styles.sRow}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>QR Ticket Enabled</Text>
              <Switch value={odEnabled ? true : qrEnabled} onValueChange={setQrEnabled} disabled={odEnabled} />
            </View>
            <View style={styles.sRow}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>Waitlist Enabled</Text>
              <Switch value={waitlistEnabled} onValueChange={setWaitlistEnabled} />
            </View>
            <View style={styles.sRow}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>Student Can Cancel</Text>
              <Switch value={studentCanCancel} onValueChange={setStudentCanCancel} />
            </View>
            <View style={styles.sRow}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>Student Cancellation Refundable</Text>
              <Switch value={studentRefund} onValueChange={setStudentRefund} />
            </View>
            <View style={styles.sRow}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>Host Cancellation Refundable</Text>
              <Switch value={hostRefund} onValueChange={setHostRefund} />
            </View>
          </View>

          <TouchableOpacity
            onPress={() => setHostAcceptsTerms((v) => !v)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <Ionicons name={hostAcceptsTerms ? 'checkbox' : 'square-outline'} size={22} color={hostAcceptsTerms ? theme.primary : theme.textMuted} />
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '800', flex: 1 }}>
              As host, I confirm and lock these cancellation & refund terms (cannot be made worse after paid tickets).
            </Text>
          </TouchableOpacity>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity style={[styles.btn, { flex: 1, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }]} onPress={() => submit(false)} disabled={busy}>
              <Text style={{ color: theme.text, fontWeight: '800' }}>Save Draft</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { flex: 1, backgroundColor: theme.primary }]} onPress={() => submit(true)} disabled={busy}>
              {busy ? <ActivityIndicator color="#FFF" /> : <Text style={{ color: '#FFF', fontWeight: '900' }}>Publish to Wheel</Text>}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1 },
  body: { padding: 16, gap: 12, maxWidth: 620, width: '100%', alignSelf: 'center', paddingBottom: 50 },
  label: { fontSize: 10.5, fontWeight: '900', color: '#94A3B8', letterSpacing: 1 },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  switchCard: { borderRadius: 16, padding: 14, borderWidth: 1, gap: 10 },
  sRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  btn: { paddingVertical: 14, borderRadius: 14, alignItems: 'center' },
});
