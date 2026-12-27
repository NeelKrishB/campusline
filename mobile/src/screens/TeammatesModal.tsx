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
import { apiRequest } from '../api/client';
import { useTheme } from '../theme/ThemeContext';

interface Props {
  eventId: string | null;
  onClose: () => void;
  onViewProfile: (userId: string) => void;
}

/**
 * Section 10: Look for Teammates (Students Only — never faculty/management).
 * - First-entry desired team size selector within event limits.
 * - Own name always pinned on top; tap any photo to view profile.
 * - Request multiple people/teams; Accepted section with Join disappears once joined.
 * - Race-safe Join on last team spot + leave team before reg_close_at.
 */
export const TeammatesModal: React.FC<Props> = ({ eventId, onClose, onViewProfile }) => {
  const { theme } = useTheme();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [desiredSize, setDesiredSize] = useState(2);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    try {
      const res = await apiRequest(`/api/events/${eventId}/teammates`);
      setData(res);
      setDesiredSize(res.my_listing?.desired_size || res.my_team?.desired_size || res.team_min_size || 2);
      setNote(res.my_listing?.note || res.my_team?.note || '');
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    if (eventId) {
      setMsg(null);
      load();
    }
  }, [eventId, load]);

  if (!eventId) return null;

  const sizeOptions: number[] = [];
  if (data) {
    for (let s = data.team_min_size; s <= data.team_max_size; s++) sizeOptions.push(s);
  }

  return (
    <Modal visible={Boolean(eventId)} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={[styles.header, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={onClose}>
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 10, fontWeight: '900', color: '#7C3AED', letterSpacing: 1.2 }}>STUDENTS ONLY</Text>
            <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text }}>Look for Teammates</Text>
          </View>
        </View>

        {loading || !data ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color="#7C3AED" />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.body}>
            {msg && (
              <View style={{ backgroundColor: theme.primarySoft, padding: 10, borderRadius: 12 }}>
                <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12.5 }}>{msg}</Text>
              </View>
            )}

            {/* PINNED ON TOP: YOUR OWN LISTING OR YOUR TEAM */}
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: '#7C3AED', borderWidth: 1.5 }]}>
              <Text style={{ fontSize: 10.5, fontWeight: '900', color: '#7C3AED', letterSpacing: 1 }}>
                {data.my_team ? 'YOUR TEAM (PINNED ON TOP)' : 'YOUR STATUS (PINNED ON TOP)'}
              </Text>

              {data.my_team ? (
                <View style={{ gap: 10, marginTop: 8 }}>
                  <Text style={{ fontSize: 17, fontWeight: '900', color: theme.text }}>
                    {data.my_team.name} ({data.my_team.current_size}/{data.my_team.desired_size}) · {data.my_team.status.toUpperCase()}
                  </Text>
                  {/* Visual Glass Pod with Numbered Squad Seats (strictly driven by real backend team members!) */}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {Array.from({ length: data.my_team.desired_size }).map((_, seatIdx) => {
                      const m = data.my_team.members[seatIdx];
                      if (m) {
                        return (
                          <TouchableOpacity
                            key={m.user_id}
                            onPress={() => onViewProfile(m.user_id)}
                            style={[
                              styles.memberChip,
                              {
                                backgroundColor: theme.primarySoft,
                                borderWidth: 1.2,
                                borderColor: '#7C3AED',
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                              },
                            ]}
                          >
                            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#7C3AED', alignItems: 'center', justifyContent: 'center' }}>
                              <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '900' }}>{seatIdx + 1}</Text>
                            </View>
                            <Text style={{ fontWeight: '800', color: theme.text, fontSize: 12 }}>
                              {m.name} {m.is_leader ? '★' : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      }
                      return (
                        <View
                          key={`empty-${seatIdx}`}
                          style={[
                            styles.memberChip,
                            {
                              backgroundColor: 'transparent',
                              borderWidth: 1.2,
                              borderStyle: 'dashed',
                              borderColor: theme.border,
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                            },
                          ]}
                        >
                          <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(148,163,184,0.2)', alignItems: 'center', justifyContent: 'center' }}>
                            <Text style={{ color: theme.textMuted, fontSize: 10, fontWeight: '900' }}>{seatIdx + 1}</Text>
                          </View>
                          <Text style={{ color: theme.textMuted, fontSize: 11.5, fontWeight: '700' }}>Open Seat</Text>
                        </View>
                      );
                    })}
                  </View>
                  <TouchableOpacity
                    style={[styles.outlineBtn, { borderColor: theme.danger, marginTop: 4 }]}
                    onPress={async () => {
                      try {
                        await apiRequest(`/api/teams/${data.my_team.id}/leave`, { method: 'POST' });
                        setMsg('Left the team.');
                        load();
                      } catch (e: any) {
                        setMsg(e.message);
                      }
                    }}
                  >
                    <Text style={{ color: theme.danger, fontWeight: '800', fontSize: 12.5 }}>Leave Team</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ gap: 10, marginTop: 8 }}>
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                    How many teammates do you want in your squad? ({data.team_min_size}–{data.team_max_size})
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {sizeOptions.map((s) => (
                      <TouchableOpacity
                        key={s}
                        onPress={() => setDesiredSize(s)}
                        style={[
                          styles.sizePill,
                          { backgroundColor: desiredSize === s ? '#7C3AED' : theme.bgElevated, borderColor: theme.border },
                        ]}
                      >
                        <Text style={{ color: desiredSize === s ? '#FFF' : theme.text, fontWeight: '900' }}>{s}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TextInput
                    value={note}
                    onChangeText={setNote}
                    placeholder="Your skills / what teammates you're looking for..."
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1, backgroundColor: '#7C3AED' }]}
                      onPress={async () => {
                        await apiRequest(`/api/events/${eventId}/teammates/listing`, {
                          method: 'POST',
                          body: { desired_size: desiredSize, note },
                        });
                        setMsg('Your name is listed on Look for Teammates!');
                        load();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800' }}>
                        {data.my_listing ? 'Update My Listing' : 'Add My Name to List'}
                      </Text>
                    </TouchableOpacity>
                    {data.my_listing && (
                      <TouchableOpacity
                        style={[styles.outlineBtn, { borderColor: theme.danger, paddingHorizontal: 14 }]}
                        onPress={async () => {
                          await apiRequest(`/api/events/${eventId}/teammates/listing`, { method: 'DELETE' });
                          setMsg('Removed from listing.');
                          load();
                        }}
                      >
                        <Text style={{ color: theme.danger, fontWeight: '800' }}>Remove</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}
            </View>

            {/* ACCEPTED SECTION WITH JOIN BUTTON (automatically disappears after joining a team!) */}
            {data.accepted_requests?.length > 0 && (
              <View style={[styles.card, { backgroundColor: 'rgba(5,150,105,0.12)', borderColor: '#059669', borderWidth: 1.5, gap: 8 }]}>
                <Text style={{ fontWeight: '900', color: '#059669', fontSize: 13 }}>
                  ACCEPTED REQUESTS — TAP JOIN TO LOCK YOUR SPOT!
                </Text>
                {data.accepted_requests.map((r: any) => (
                  <View key={r.request_id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontWeight: '800', color: theme.text }}>{r.target_label}</Text>
                    <TouchableOpacity
                      style={[styles.miniBtn, { backgroundColor: '#059669' }]}
                      onPress={async () => {
                        try {
                          await apiRequest(`/api/teammates/requests/${r.request_id}/join`, { method: 'POST' });
                          setMsg('Joined team! Other pending requests closed automatically.');
                          load();
                        } catch (e: any) {
                          setMsg(e.message);
                          load();
                        }
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>Join</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {/* INCOMING REQUESTS */}
            {data.incoming_requests?.length > 0 && (
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.accent, gap: 10 }]}>
                <Text style={{ fontWeight: '900', color: theme.accent, fontSize: 13 }}>INCOMING REQUESTS</Text>
                {data.incoming_requests.map((r: any) => (
                  <View key={r.request_id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <TouchableOpacity onPress={() => onViewProfile(r.from_user_id)} style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', color: theme.text }}>{r.from_name}</Text>
                      <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                        {r.from_stream} · {(r.from_skills || []).slice(0, 3).join(', ')}
                      </Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={[styles.miniBtn, { backgroundColor: '#059669' }]}
                        onPress={async () => {
                          await apiRequest(`/api/teammates/requests/${r.request_id}/accept`, { method: 'POST' });
                          load();
                        }}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Accept</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.miniBtn, { backgroundColor: '#DC2626' }]}
                        onPress={async () => {
                          await apiRequest(`/api/teammates/requests/${r.request_id}/decline`, { method: 'POST' });
                          load();
                        }}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Decline</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* OPEN STUDENTS & FORMING TEAMS */}
            <Text style={{ fontSize: 11, fontWeight: '900', color: theme.textMuted, letterSpacing: 1 }}>
              OPEN STUDENTS & TEAMS LOOKING ({data.open_entries?.length || 0})
            </Text>
            {(data.open_entries || []).map((entry: any, idx: number) => (
              <View key={entry.user_id || entry.team_id || idx} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <TouchableOpacity
                    onPress={() =>
                      onViewProfile(entry.entry_type === 'solo' ? entry.user_id : entry.members?.[0]?.user_id)
                    }
                    style={[styles.avatar, { backgroundColor: '#7C3AED22' }]}
                  >
                    <Text style={{ color: '#7C3AED', fontWeight: '900', fontSize: 16 }}>
                      {(entry.name || 'T').slice(0, 1).toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '900', color: theme.text, fontSize: 15 }}>
                      {entry.name} {entry.entry_type === 'team' ? `(${entry.current_size}/${entry.desired_size})` : `(Wants ${entry.desired_size})`}
                    </Text>
                    <Text style={{ fontSize: 12, color: theme.textMuted }}>
                      {entry.entry_type === 'solo'
                        ? `${entry.stream} · ${(entry.skills || []).slice(0, 4).join(', ')}`
                        : `Members: ${(entry.members || []).map((m: any) => m.name).join(', ')}`}
                    </Text>
                    {entry.note ? <Text style={{ fontSize: 12.5, color: theme.text, marginTop: 4 }}>{entry.note}</Text> : null}
                  </View>
                  {!data.my_team && (
                    <TouchableOpacity
                      disabled={Boolean(entry.my_request_status)}
                      style={[
                        styles.miniBtn,
                        { backgroundColor: entry.my_request_status ? theme.border : '#7C3AED' },
                      ]}
                      onPress={async () => {
                        try {
                          await apiRequest(`/api/events/${eventId}/teammates/request`, {
                            method: 'POST',
                            body:
                              entry.entry_type === 'solo'
                                ? { target_user_id: entry.user_id }
                                : { target_team_id: entry.team_id },
                          });
                          load();
                        } catch (e: any) {
                          setMsg(e.message);
                        }
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>
                        {entry.my_request_status ? entry.my_request_status : 'Request'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 10, elevation: 4 },
  body: { padding: 16, gap: 12, maxWidth: 620, width: '100%', alignSelf: 'center', paddingBottom: 44 },
  card: { borderRadius: 20, padding: 16, borderWidth: 1.2, shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.14, shadowRadius: 14, elevation: 6 },
  memberChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  sizePill: { width: 42, height: 38, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13.5 },
  primaryBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  outlineBtn: { borderWidth: 1.5, borderRadius: 12, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  miniBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
