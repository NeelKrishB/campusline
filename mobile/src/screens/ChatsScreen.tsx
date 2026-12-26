import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest, formatCollegeTime } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

/**
 * Section 9 & 4: College-wide People Search, Direct Messages, WhatsApp-like Group Chats,
 * User Blocking, and Reporting (Accounts & Individual Messages).
 */
export const ChatsScreen: React.FC<{ onViewProfile: (userId: string) => void }> = ({ onViewProfile }) => {
  const { theme } = useTheme();
  const { user } = useAuth();

  const [convs, setConvs] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState<any[]>([]);
  const [activeConv, setActiveConv] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [draft, setDraft] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  // Create Group modal
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const loadConvs = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([
        apiRequest<any[]>('/api/chats'),
        apiRequest<any[]>(`/api/chats/users/search?q=${encodeURIComponent(search.trim())}`),
      ]);
      setConvs(c);
      setPeople(p);
    } catch {}
  }, [search]);

  useEffect(() => {
    loadConvs();
  }, [loadConvs]);

  const openConversation = async (conv: any) => {
    setActiveConv(conv);
    setBanner(null);
    try {
      const msgs = await apiRequest<any[]>(`/api/chats/${conv.id}/messages`);
      setMessages(msgs);
    } catch (e: any) {
      setBanner(e.message);
    }
  };

  const startDm = async (person: any) => {
    try {
      const conv = await apiRequest('/api/chats/dm', {
        method: 'POST',
        body: { recipient_user_id: person.id },
      });
      await openConversation(conv);
      loadConvs();
    } catch (e: any) {
      setBanner(e.message);
    }
  };

  const sendMsg = async () => {
    if (!activeConv || !draft.trim()) return;
    const text = draft.trim();
    setDraft('');
    try {
      const m = await apiRequest(`/api/chats/${activeConv.id}/messages`, {
        method: 'POST',
        body: { content: text, client_msg_id: `dm_${Date.now()}` },
      });
      setMessages((prev) => [...prev, m]);
      loadConvs();
    } catch (e: any) {
      setBanner(e.message);
    }
  };

  if (activeConv) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={[styles.header, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={() => setActiveConv(null)}>
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={{ flex: 1 }}
            onPress={() => activeConv.other_user_id && onViewProfile(activeConv.other_user_id)}
          >
            <Text style={{ fontSize: 17, fontWeight: '900', color: theme.text }}>{activeConv.name}</Text>
            <Text style={{ fontSize: 11, color: theme.textMuted }}>
              {activeConv.type === 'dm' ? 'Tap to view profile' : `${activeConv.member_count || ''} group members`}
            </Text>
          </TouchableOpacity>
          {activeConv.other_user_id && (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={async () => {
                  await apiRequest(`/api/safety/block/${activeConv.other_user_id}`, { method: 'POST' });
                  setBanner('User blocked. You will no longer exchange DMs.');
                }}
              >
                <Ionicons name="ban-outline" size={20} color="#DC2626" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={async () => {
                  await apiRequest('/api/safety/report-account', {
                    method: 'POST',
                    body: { reported_user_id: activeConv.other_user_id, reason: 'Suspected non-college account or abuse' },
                  });
                  setBanner('Account reported to Founders.');
                }}
              >
                <Ionicons name="flag-outline" size={20} color="#F59E0B" />
              </TouchableOpacity>
            </View>
          )}
        </View>

        {banner && (
          <View style={{ backgroundColor: theme.primarySoft, padding: 10 }}>
            <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12 }}>{banner}</Text>
          </View>
        )}

        <FlatList
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          renderItem={({ item }) => {
            const mine = item.sender_id === user?.id;
            return (
              <View style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start' }}>
                <View
                  style={[
                    styles.bubble,
                    { backgroundColor: mine ? theme.primary : theme.card, borderColor: theme.border },
                  ]}
                >
                  {!mine && activeConv.type === 'group' && (
                    <Text style={{ fontSize: 11, fontWeight: '900', color: theme.accent }}>{item.sender_name}</Text>
                  )}
                  <Text style={{ color: mine ? '#FFF' : theme.text, fontSize: 14 }}>{item.content}</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <Text style={{ fontSize: 10, color: mine ? '#BAE6FD' : theme.textMuted }}>
                      {formatCollegeTime(item.created_at, user?.college_timezone || 'Asia/Kolkata', 'time')}
                    </Text>
                    {!mine && (
                      <TouchableOpacity
                        onPress={async () => {
                          await apiRequest('/api/safety/report-message', {
                            method: 'POST',
                            body: { source_type: activeConv.type, message_id: item.id, reason: 'Reported chat message' },
                          });
                          setBanner('Reported ONLY this single message to Founders (other private chats remain private).');
                        }}
                      >
                        <Ionicons name="flag-outline" size={12} color={theme.textMuted} />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>
            );
          }}
        />

        <View style={[styles.composer, { backgroundColor: theme.bgElevated, borderTopColor: theme.border }]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Message..."
            placeholderTextColor={theme.textMuted}
            style={[styles.input, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
            onSubmitEditing={sendMsg}
          />
          <TouchableOpacity onPress={sendMsg} style={styles.sendBtn}>
            <Ionicons name="send" size={18} color="#FFF" />
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <View style={styles.topRow}>
        <View>
          <Text style={{ fontSize: 11, fontWeight: '900', color: theme.accent, letterSpacing: 1.2 }}>CAMPUS MESSENGER</Text>
          <Text style={{ fontSize: 28, fontWeight: '900', color: theme.text }}>Chats</Text>
        </View>
        <TouchableOpacity
          onPress={() => setShowGroupModal(true)}
          style={[styles.groupBtn, { backgroundColor: theme.primary }]}
        >
          <Ionicons name="people-outline" size={16} color="#FFF" />
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>New Group</Text>
        </TouchableOpacity>
      </View>

      {banner && <Text style={{ color: theme.danger, fontWeight: '700', marginBottom: 8 }}>{banner}</Text>}

      {/* Search anyone in the SAME college */}
      <View style={[styles.searchBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Ionicons name="search" size={18} color={theme.textMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search students & faculty in your college..."
          placeholderTextColor={theme.textMuted}
          style={{ flex: 1, color: theme.text, paddingVertical: 10, fontSize: 14 }}
        />
      </View>

      {/* People Strip */}
      <Text style={[styles.secTitle, { color: theme.textMuted }]}>PEOPLE IN YOUR COLLEGE</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, marginBottom: 18 }}>
        {people.map((p) => (
          <TouchableOpacity
            key={p.id}
            onPress={() => startDm(p)}
            style={[styles.personCard, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <View style={[styles.avatar, { backgroundColor: theme.primarySoft }]}>
              <Text style={{ color: theme.primary, fontWeight: '900', fontSize: 16 }}>
                {p.name.slice(0, 1).toUpperCase()}
              </Text>
            </View>
            <Text style={{ fontWeight: '800', color: theme.text, fontSize: 12.5, marginTop: 6 }} numberOfLines={1}>
              {p.name}
            </Text>
            <Text style={{ fontSize: 10.5, color: theme.textMuted }} numberOfLines={1}>
              {p.subtitle || p.role}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Conversations */}
      <Text style={[styles.secTitle, { color: theme.textMuted }]}>DIRECT MESSAGES & GROUPS</Text>
      <View style={{ gap: 10 }}>
        {convs.map((c) => (
          <TouchableOpacity
            key={c.id}
            onPress={() => openConversation(c)}
            style={[styles.convRow, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <View style={[styles.avatar, { backgroundColor: c.type === 'group' ? '#7C3AED22' : theme.primarySoft }]}>
              <Ionicons
                name={c.type === 'group' ? 'people' : 'person'}
                size={20}
                color={c.type === 'group' ? '#7C3AED' : theme.primary}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: theme.text, fontSize: 15 }}>{c.name}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 12.5 }} numberOfLines={1}>
                {c.last_message || 'Start chatting...'}
              </Text>
            </View>
            {c.unread_count > 0 && (
              <View style={styles.unread}>
                <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 11 }}>{c.unread_count}</Text>
              </View>
            )}
          </TouchableOpacity>
        ))}
      </View>

      {/* Create Group Chat Modal */}
      <Modal visible={showGroupModal} transparent animationType="slide" onRequestClose={() => setShowGroupModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: theme.border, gap: 10 }]}>
            <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text }}>Create College Group Chat</Text>
            <TextInput
              value={groupName}
              onChangeText={setGroupName}
              placeholder="Group Name (e.g. Robotics Sprint Squad)"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
            <ScrollView style={{ maxHeight: 220 }}>
              {people.map((p) => {
                const picked = selectedIds.includes(p.id);
                return (
                  <TouchableOpacity
                    key={p.id}
                    onPress={() =>
                      setSelectedIds((prev) => (picked ? prev.filter((id) => id !== p.id) : [...prev, p.id]))
                    }
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}
                  >
                    <Ionicons name={picked ? 'checkbox' : 'square-outline'} size={20} color={picked ? theme.primary : theme.textMuted} />
                    <Text style={{ color: theme.text, fontWeight: '700' }}>{p.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={[styles.btn, { flex: 1, backgroundColor: theme.card }]} onPress={() => setShowGroupModal(false)}>
                <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btn, { flex: 1, backgroundColor: theme.primary }]}
                onPress={async () => {
                  if (!groupName.trim() || selectedIds.length === 0) return;
                  const g = await apiRequest('/api/chats/groups', {
                    method: 'POST',
                    body: { name: groupName, member_user_ids: selectedIds },
                  });
                  setGroupName('');
                  setSelectedIds([]);
                  setShowGroupModal(false);
                  loadConvs();
                  openConversation(g);
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 50, paddingBottom: 110, maxWidth: 620, width: '100%', alignSelf: 'center' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  groupBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 999 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, marginBottom: 16 },
  secTitle: { fontSize: 10.5, fontWeight: '900', letterSpacing: 1.1, marginBottom: 8 },
  personCard: { width: 122, borderRadius: 18, padding: 12, borderWidth: 1, alignItems: 'center', shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 10, elevation: 4 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  convRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1, shadowColor: '#020617', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.11, shadowRadius: 12, elevation: 4 },
  unread: { backgroundColor: '#0284C7', minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1 },
  bubble: { maxWidth: '80%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1 },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, paddingBottom: 22, borderTopWidth: 1 },
  input: { flex: 1, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14 },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#0284C7', alignItems: 'center', justifyContent: 'center' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.72)', justifyContent: 'center', padding: 18 },
  modalCard: { borderRadius: 22, padding: 18, borderWidth: 1, maxWidth: 460, width: '100%', alignSelf: 'center' },
  btn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
});
