import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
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
import { apiRequest, formatCollegeTime, getAccessToken, getWsBaseUrl } from '../api/client';
import { PaperAeroplaneFlight, TrainCarriageBackdrop } from '../components/art/TrainCarriageArt';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

interface Props {
  forumId: string | null;
  clubMembers: any[];
  onClose: () => void;
}

/**
 * Section 12.5: WhatsApp-style Forum Chat inside the Train Carriage.
 * - Real WebSocket sync + optimistic Send with client_msg_id offline retry (no duplicates).
 * - Launches PaperAeroplaneFlight out the carriage window on Send (never delays typing!).
 * - Failed send shows Retry and NO plane; incoming messages have NO plane.
 * - Coordinator/Admin panel for managing members, invite links, and immediate removal.
 */
export const TrainChatModal: React.FC<Props> = ({ forumId, clubMembers, onClose }) => {
  const { theme } = useTheme();
  const { user } = useAuth();

  const [forum, setForum] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [draft, setDraft] = useState('');
  const [planeTick, setPlaneTick] = useState(0);
  const [revokedReason, setRevokedReason] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [reportBanner, setReportBanner] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  const loadForum = useCallback(async () => {
    if (!forumId) return;
    try {
      const [detail, msgs] = await Promise.all([
        apiRequest(`/api/forums/${forumId}`),
        apiRequest<any[]>(`/api/forums/${forumId}/messages`),
      ]);
      setForum(detail);
      setMessages(msgs.map((m) => ({ ...m, delivery: 'delivered' })));
      setRevokedReason(null);
    } catch (e: any) {
      setRevokedReason(e.message || 'Access unavailable');
    }
  }, [forumId]);

  useEffect(() => {
    if (!forumId) return;
    loadForum();

    let active = true;
    (async () => {
      const tok = await getAccessToken();
      if (!tok || !active) return;
      try {
        const ws = new WebSocket(`${getWsBaseUrl()}/ws/forums/${forumId}?token=${encodeURIComponent(tok)}`);
        wsRef.current = ws;
        ws.onmessage = (evt) => {
          try {
            const payload = JSON.parse(evt.data);
            if (payload.type === 'access_revoked') {
              setRevokedReason(payload.reason || 'You were removed from this forum.');
              ws.close();
            } else if (payload.type === 'new_message') {
              // Incoming messages have NO paper aeroplane animation
              setMessages((prev) => {
                if (prev.some((m) => m.id === payload.id || (payload.client_msg_id && m.client_msg_id === payload.client_msg_id))) {
                  return prev.map((m) =>
                    m.client_msg_id && m.client_msg_id === payload.client_msg_id
                      ? { ...payload, delivery: 'delivered' }
                      : m
                  );
                }
                return [...prev, { ...payload, delivery: 'delivered' }];
              });
            }
          } catch {}
        };
      } catch {}
    })();

    return () => {
      active = false;
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [forumId, loadForum]);

  const sendMessage = async (retryMsg?: any) => {
    if (!forumId) return;
    const text = retryMsg ? retryMsg.content : draft.trim();
    if (!text) return;
    const clientId = retryMsg ? retryMsg.client_msg_id : `cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    if (!retryMsg) {
      setDraft('');
      setMessages((prev) => [
        ...prev,
        {
          id: clientId,
          client_msg_id: clientId,
          sender_id: user?.id,
          sender_name: user?.name,
          content: text,
          created_at: new Date().toISOString(),
          delivery: 'sending',
        },
      ]);
    } else {
      setMessages((prev) => prev.map((m) => (m.client_msg_id === clientId ? { ...m, delivery: 'sending' } : m)));
    }

    try {
      const saved = await apiRequest(`/api/forums/${forumId}/messages`, {
        method: 'POST',
        body: { content: text, client_msg_id: clientId },
      });
      // Fly the paper aeroplane out the train window on confirmed send!
      setPlaneTick((n) => n + 1);
      setMessages((prev) =>
        prev.map((m) => (m.client_msg_id === clientId ? { ...saved, delivery: 'delivered' } : m))
      );
    } catch {
      // Failed send -> NO paper plane, show Retry button!
      setMessages((prev) =>
        prev.map((m) => (m.client_msg_id === clientId ? { ...m, delivery: 'failed' } : m))
      );
    }
  };

  const reportMessage = async (msg: any) => {
    try {
      await apiRequest('/api/safety/report-message', {
        method: 'POST',
        body: { source_type: 'forum', message_id: msg.id, reason: 'Inappropriate forum message' },
      });
      setReportBanner('Message reported to Founders for review.');
      setTimeout(() => setReportBanner(null), 3000);
    } catch {}
  };

  if (!forumId) return null;

  return (
    <Modal visible={Boolean(forumId)} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TrainCarriageBackdrop
          isDark={theme.isDark}
          planeLaunchKey={planeTick}
          forumVisibility={(forum?.visibility as any) || 'public'}
        />

        {/* Train Carriage Header */}
        <View style={[styles.header, { backgroundColor: theme.isDark ? 'rgba(11,17,32,0.92)' : 'rgba(92,58,33,0.92)' }]}>
          <TouchableOpacity onPress={onClose} style={{ padding: 4 }}>
            <Ionicons name="arrow-back" size={22} color="#FEF3C7" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#FDE68A', fontSize: 10, fontWeight: '900', letterSpacing: 1.2 }}>
              CARRIAGE CHAT · {(forum?.visibility || '').replace('_', ' ').toUpperCase()}
            </Text>
            <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '900' }} numberOfLines={1}>
              {forum?.name || 'Forum'}
            </Text>
          </View>
          {forum?.permissions?.can_manage_members && (
            <TouchableOpacity onPress={() => setShowSettings(true)} style={{ padding: 6 }}>
              <Ionicons name="people-outline" size={22} color="#FDE68A" />
            </TouchableOpacity>
          )}
        </View>

        {reportBanner && (
          <View style={{ backgroundColor: '#059669', padding: 8, alignItems: 'center' }}>
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>{reportBanner}</Text>
          </View>
        )}

        {revokedReason ? (
          <View style={styles.revokedBox}>
            <Ionicons name="lock-closed" size={40} color="#F87171" />
            <Text style={{ color: theme.text, fontWeight: '900', fontSize: 17, marginTop: 10 }}>Access Revoked</Text>
            <Text style={{ color: theme.textMuted, textAlign: 'center', marginTop: 4 }}>{revokedReason}</Text>
          </View>
        ) : (
          <>
            <FlatList
              data={messages}
              keyExtractor={(m) => m.id || m.client_msg_id}
              contentContainerStyle={{ padding: 14, paddingBottom: 24, gap: 10 }}
              renderItem={({ item }) => {
                const mine = item.sender_id === user?.id;
                return (
                  <View style={[styles.bubbleWrap, mine ? styles.bubbleMine : styles.bubbleOther]}>
                    <View
                      style={[
                        styles.bubble,
                        {
                          backgroundColor: mine
                            ? theme.isDark
                              ? '#0369A1'
                              : '#0284C7'
                            : theme.isDark
                            ? 'rgba(15,23,48,0.92)'
                            : 'rgba(255,253,248,0.95)',
                          borderColor: mine ? 'transparent' : theme.border,
                        },
                      ]}
                    >
                      {!mine && (
                        <Text style={{ fontSize: 11, fontWeight: '900', color: theme.accent, marginBottom: 2 }}>
                          {item.sender_name}
                        </Text>
                      )}
                      <Text style={{ color: mine ? '#FFF' : theme.text, fontSize: 14, lineHeight: 20 }}>
                        {item.content}
                      </Text>
                      <View style={styles.bubbleMeta}>
                        <Text style={{ fontSize: 10, color: mine ? '#BAE6FD' : theme.textMuted }}>
                          {formatCollegeTime(item.created_at, user?.college_timezone || 'Asia/Kolkata', 'time')}
                        </Text>
                        {mine && (
                          <Text style={{ fontSize: 10, fontWeight: '800', color: item.delivery === 'failed' ? '#FCA5A5' : '#BAE6FD' }}>
                            {item.delivery === 'sending' ? '⏳' : item.delivery === 'failed' ? 'Failed' : '✓✓'}
                          </Text>
                        )}
                        {!mine && (
                          <TouchableOpacity onPress={() => reportMessage(item)}>
                            <Ionicons name="flag-outline" size={12} color={theme.textMuted} />
                          </TouchableOpacity>
                        )}
                      </View>
                      {item.delivery === 'failed' && (
                        <TouchableOpacity onPress={() => sendMessage(item)} style={styles.retryBtn}>
                          <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 11 }}>Tap to Retry</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              }}
            />

            {/* Paper Aeroplane launching out the train window on send */}
            <PaperAeroplaneFlight launchKey={planeTick} />

            {/* Message Composer (or Read-Only Banner for admins_only / advisor) */}
            {forum?.permissions?.can_post ? (
              <View style={[styles.composer, { backgroundColor: theme.bgElevated, borderTopColor: theme.border }]}>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Write a message on the express..."
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
                  onSubmitEditing={() => sendMessage()}
                />
                <TouchableOpacity onPress={() => sendMessage()} style={styles.sendBtn}>
                  <Ionicons name="paper-plane" size={18} color="#FFF" />
                </TouchableOpacity>
              </View>
            ) : (
              <View style={[styles.composer, { backgroundColor: theme.bgElevated, justifyContent: 'center' }]}>
                <Text style={{ color: theme.textMuted, fontWeight: '700', fontSize: 12.5 }}>
                  Only forum admins can post in this carriage (read-only).
                </Text>
              </View>
            )}
          </>
        )}

        {/* Forum Member & Invite Link Manager */}
        <Modal visible={showSettings} transparent animationType="slide" onRequestClose={() => setShowSettings(false)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 }}>
                <Text style={{ fontSize: 17, fontWeight: '900', color: theme.text }}>Forum Members & Invite Links</Text>
                <TouchableOpacity onPress={() => setShowSettings(false)}>
                  <Ionicons name="close" size={22} color={theme.textMuted} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 420 }}>
                {forum?.permissions?.is_coordinator && (
                  <View style={{ marginBottom: 14 }}>
                    <TouchableOpacity
                      style={[styles.actionBtn, { backgroundColor: theme.primary }]}
                      onPress={async () => {
                        await apiRequest(`/api/forums/${forumId}/invite-links`, {
                          method: 'POST',
                          body: { expires_in_hours: 48, max_uses: 50 },
                        });
                        loadForum();
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12.5 }}>Generate Expiring Invite Link</Text>
                    </TouchableOpacity>
                    {(forum.invite_links || []).map((l: any) => (
                      <View key={l.id} style={styles.memberRow}>
                        <Text selectable style={{ color: theme.text, fontSize: 11.5, flex: 1 }}>
                          Code: {l.token} ({l.revoked_at ? 'Revoked' : `${l.use_count}/${l.max_uses} uses`})
                        </Text>
                        {!l.revoked_at && (
                          <TouchableOpacity
                            onPress={async () => {
                              await apiRequest(`/api/forums/${forumId}/invite-links/${l.id}`, { method: 'DELETE' });
                              loadForum();
                            }}
                          >
                            <Text style={{ color: '#DC2626', fontWeight: '800', fontSize: 12 }}>Revoke</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ))}
                  </View>
                )}

                <Text style={{ fontWeight: '800', color: theme.text, marginBottom: 6 }}>Current Members</Text>
                {(forum?.members || []).map((m: any) => (
                  <View key={m.user_id} style={styles.memberRow}>
                    <Text style={{ color: theme.text, flex: 1, fontSize: 13 }}>
                      {m.name} {m.is_forum_admin ? '★ Admin' : ''}
                    </Text>
                    {m.user_id !== forum.created_by && (
                      <TouchableOpacity
                        onPress={async () => {
                          await apiRequest(`/api/forums/${forumId}/members/${m.user_id}`, { method: 'DELETE' });
                          loadForum();
                        }}
                      >
                        <Text style={{ color: '#DC2626', fontWeight: '800', fontSize: 12 }}>Remove</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}

                <Text style={{ fontWeight: '800', color: theme.text, marginTop: 12, marginBottom: 6 }}>
                  Invite Club Member (or Make Forum Admin)
                </Text>
                {clubMembers.map((cm) => (
                  <View key={cm.user_id} style={styles.memberRow}>
                    <Text style={{ color: theme.textMuted, flex: 1, fontSize: 12.5 }}>
                      {cm.name} ({cm.role})
                    </Text>
                    <TouchableOpacity
                      onPress={async () => {
                        await apiRequest(`/api/forums/${forumId}/members`, {
                          method: 'POST',
                          body: { user_id: cm.user_id, is_forum_admin: false, can_manage_members: false },
                        });
                        loadForum();
                      }}
                    >
                      <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12, marginRight: 10 }}>Invite</Text>
                    </TouchableOpacity>
                    {forum?.permissions?.is_coordinator && (
                      <TouchableOpacity
                        onPress={async () => {
                          await apiRequest(`/api/forums/${forumId}/members`, {
                            method: 'POST',
                            body: { user_id: cm.user_id, is_forum_admin: true, can_manage_members: true },
                          });
                          loadForum();
                        }}
                      >
                        <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 12 }}>Admin</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 14 },
  revokedBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28 },
  bubbleWrap: { flexDirection: 'row' },
  bubbleMine: { justifyContent: 'flex-end' },
  bubbleOther: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1 },
  bubbleMeta: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginTop: 4 },
  retryBtn: { marginTop: 6, backgroundColor: '#DC2626', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 8, alignSelf: 'flex-end' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, paddingBottom: 20, borderTopWidth: 1 },
  input: { flex: 1, borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10, fontSize: 14 },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#0284C7', alignItems: 'center', justifyContent: 'center' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.72)', justifyContent: 'center', padding: 18 },
  modalCard: { borderRadius: 22, padding: 18, borderWidth: 1, maxWidth: 480, width: '100%', alignSelf: 'center' },
  actionBtn: { paddingVertical: 10, borderRadius: 10, alignItems: 'center', marginBottom: 8 },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(148,163,184,0.2)' },
});
