import React, { useCallback, useEffect, useState } from 'react';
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
import { apiRequest, formatCollegeTime, formatRupees } from '../api/client';
import { PaymentOrderPayload, RazorpayCheckoutModal } from '../components/RazorpayCheckoutModal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

interface Props {
  visible: boolean;
  onClose: () => void;
  onOpenEvent: (eventId: string) => void;
}

export const FestsModal: React.FC<Props> = ({ visible, onClose, onOpenEvent }) => {
  const { theme } = useTheme();
  const { user } = useAuth();
  const [fests, setFests] = useState<any[]>([]);
  const [selectedFest, setSelectedFest] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [clashes, setClashes] = useState<any[]>([]);
  const [checkoutOrder, setCheckoutOrder] = useState<PaymentOrderPayload | null>(null);
  const [pickedSubEvents, setPickedSubEvents] = useState<string[]>([]);

  // Faculty create fest
  const [showCreate, setShowCreate] = useState(false);
  const [festName, setFestName] = useState('');
  const [festOdMode, setFestOdMode] = useState<'per_day' | 'per_sub_event'>('per_sub_event');

  const loadFests = useCallback(async () => {
    setLoading(true);
    try {
      const list = await apiRequest<any[]>('/api/fests');
      setFests(list);
      if (list.length > 0) {
        const detail = await apiRequest(`/api/fests/${list[0].id}`);
        setSelectedFest(detail);
      }
    } catch {}
    finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setBanner(null);
      setClashes([]);
      loadFests();
    }
  }, [visible, loadFests]);

  const selectFest = async (id: string) => {
    const detail = await apiRequest(`/api/fests/${id}`);
    setSelectedFest(detail);
    setPickedSubEvents([]);
    setClashes([]);
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={[styles.header, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={onClose}>
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 10, fontWeight: '900', color: '#7C3AED', letterSpacing: 1.2 }}>COLLEGE-WIDE FESTS & PASSES</Text>
            <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text }}>Fests Hub</Text>
          </View>
          {user?.role === 'faculty_management' && (
            <TouchableOpacity onPress={() => setShowCreate((v) => !v)} style={styles.addBtn}>
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>+ Fest</Text>
            </TouchableOpacity>
          )}
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {banner && (
            <View style={{ backgroundColor: theme.primarySoft, padding: 12, borderRadius: 12 }}>
              <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 13 }}>{banner}</Text>
            </View>
          )}

          {showCreate && user?.role === 'faculty_management' && (
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: '#7C3AED', gap: 10 }]}>
              <Text style={{ fontWeight: '900', color: theme.text }}>Launch College-Wide Fest</Text>
              <TextInput
                value={festName}
                onChangeText={setFestName}
                placeholder="Fest Name (e.g. SNU Equinox 2026)"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['per_sub_event', 'per_day'] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setFestOdMode(m)}
                    style={[styles.chip, { backgroundColor: festOdMode === m ? '#7C3AED' : theme.bgElevated, borderColor: theme.border }]}
                  >
                    <Text style={{ color: festOdMode === m ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12 }}>
                      OD: {m === 'per_day' ? 'Per Day' : 'Per Sub-Event'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: '#7C3AED' }]}
                onPress={async () => {
                  if (!festName.trim()) return;
                  const now = new Date();
                  await apiRequest('/api/fests', {
                    method: 'POST',
                    body: {
                      name: festName,
                      start_at: new Date(now.getTime() + 7 * 86400000).toISOString(),
                      end_at: new Date(now.getTime() + 10 * 86400000).toISOString(),
                      od_mode: festOdMode,
                    },
                  });
                  setFestName('');
                  setShowCreate(false);
                  loadFests();
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '900' }}>Create Fest</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Fest selector ribbon */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {fests.map((f) => (
              <TouchableOpacity
                key={f.id}
                onPress={() => selectFest(f.id)}
                style={[
                  styles.chip,
                  { backgroundColor: selectedFest?.id === f.id ? '#7C3AED' : theme.card, borderColor: theme.border },
                ]}
              >
                <Text style={{ color: selectedFest?.id === f.id ? '#FFF' : theme.text, fontWeight: '800' }}>{f.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {loading || !selectedFest ? (
            <ActivityIndicator size="large" color="#7C3AED" style={{ marginTop: 30 }} />
          ) : (
            <View style={{ gap: 14 }}>
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: '#7C3AED' }]}>
                <Text style={{ fontSize: 22, fontWeight: '900', color: theme.text }}>{selectedFest.name}</Text>
                <Text style={{ color: theme.textMuted, marginTop: 4 }}>{selectedFest.description}</Text>
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#7C3AED', marginTop: 8 }}>
                  OD Mode: {selectedFest.od_mode === 'per_day' ? 'Per Day' : 'Per Sub-Event'} · Cap: {selectedFest.max_total_sub_events} sub-events
                </Text>
              </View>

              {/* Tiered Passes (Gold All-Access / Silver Choose-Any-N / Bronze Fixed Tier) */}
              <Text style={[styles.secHead, { color: theme.text }]}>Fest Passes</Text>
              {(selectedFest.passes || []).map((p: any) => (
                <View key={p.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 16, fontWeight: '900', color: theme.text }}>{p.name}</Text>
                    <Text style={{ fontSize: 16, fontWeight: '900', color: '#7C3AED' }}>{formatRupees(p.fee_paise)}</Text>
                  </View>
                  <Text style={{ fontSize: 12.5, color: theme.textMuted, marginTop: 3 }}>
                    {p.description} ({p.pass_type.replace('_', ' ')}
                    {p.max_choices ? ` · Pick ${p.max_choices}` : ''}) · {p.remaining} left
                  </Text>
                  {user?.role === 'student' && (
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: '#7C3AED', marginTop: 10 }]}
                      onPress={async () => {
                        try {
                          const res = await apiRequest(`/api/fests/${selectedFest.id}/passes/${p.id}/purchase`, {
                            method: 'POST',
                          });
                          if (res.confirmed) {
                            setBanner(`Purchased ${p.name}! Select your sub-events below.`);
                            selectFest(selectedFest.id);
                          } else if (res.payment_required) {
                            setCheckoutOrder(res.payment);
                          }
                        } catch (e: any) {
                          setBanner(e.message);
                        }
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800' }}>Get {p.name}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}

              {/* Sub-Event Picker for Owned Fest Pass with Time-Clash Warning! */}
              {selectedFest.my_pass_purchases?.length > 0 && (
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: '#059669', borderWidth: 1.5, gap: 8 }]}>
                  <Text style={{ fontWeight: '900', color: '#059669', fontSize: 15 }}>
                    Your Active Fest Pass — Claim Sub-Events
                  </Text>
                  {clashes.map((c, idx) => (
                    <View key={idx} style={{ backgroundColor: 'rgba(217,119,6,0.16)', padding: 10, borderRadius: 10 }}>
                      <Text style={{ color: '#D97706', fontWeight: '800', fontSize: 12 }}>⚠️ {c.message}</Text>
                    </View>
                  ))}
                  {(selectedFest.sub_events || []).map((se: any) => {
                    const checked = pickedSubEvents.includes(se.id);
                    return (
                      <TouchableOpacity
                        key={se.id}
                        onPress={() =>
                          setPickedSubEvents((prev) =>
                            checked ? prev.filter((id) => id !== se.id) : [...prev, se.id]
                          )
                        }
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}
                      >
                        <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={20} color={checked ? '#059669' : theme.textMuted} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontWeight: '800', color: theme.text }}>{se.title}</Text>
                          <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                            {formatCollegeTime(se.start_at)} · {se.seats.available_seats} seats open
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: '#059669' }]}
                    onPress={async () => {
                      if (pickedSubEvents.length === 0) return;
                      try {
                        const pp = selectedFest.my_pass_purchases[0];
                        const res = await apiRequest(`/api/fests/pass-purchases/${pp.id}/select-events`, {
                          method: 'POST',
                          body: { event_ids: pickedSubEvents },
                        });
                        setClashes(res.time_clashes || []);
                        setBanner(`Booked ${res.created_registration_ids.length} sub-event(s) with your Fest Pass!`);
                        selectFest(selectedFest.id);
                      } catch (e: any) {
                        setBanner(e.message);
                      }
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800' }}>Confirm Sub-Event Selection</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Fest Sub-Events List */}
              <Text style={[styles.secHead, { color: theme.text }]}>Fest Sub-Events ({selectedFest.sub_events?.length || 0})</Text>
              {(selectedFest.sub_events || []).map((se: any) => (
                <TouchableOpacity
                  key={se.id}
                  onPress={() => {
                    onClose();
                    onOpenEvent(se.id);
                  }}
                  style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ fontWeight: '900', color: theme.text, fontSize: 15 }}>{se.title}</Text>
                  <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>
                    {formatCollegeTime(se.start_at)} · {se.venue} · {se.seats.available_seats} seats open
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </ScrollView>

        <RazorpayCheckoutModal
          visible={Boolean(checkoutOrder)}
          payment={checkoutOrder}
          onClose={() => setCheckoutOrder(null)}
          onSuccess={() => {
            setCheckoutOrder(null);
            setBanner('Fest Pass payment confirmed! You can now pick sub-events and view your pass in Wallet.');
            if (selectedFest) selectFest(selectedFest.id);
          }}
          onFailure={(msg) => {
            setCheckoutOrder(null);
            setBanner(msg);
          }}
        />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 10, elevation: 4 },
  addBtn: { backgroundColor: '#7C3AED', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  body: { padding: 16, gap: 12, maxWidth: 640, width: '100%', alignSelf: 'center', paddingBottom: 48 },
  card: { borderRadius: 20, padding: 16, borderWidth: 1.2, shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.14, shadowRadius: 14, elevation: 6 },
  secHead: { fontSize: 16, fontWeight: '900' },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  primaryBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
});
