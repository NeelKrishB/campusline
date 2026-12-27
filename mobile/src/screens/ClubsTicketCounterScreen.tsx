import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { apiRequest } from '../api/client';
import { SpatialAudio } from '../audio/spatialAudio';
import { LiquidGlassCard, LiquidGlassPill, SplitFlapText } from '../components/LiquidGlass';
import { PlatformTrainTopView } from '../components/art/PlatformTrainTopView';
import { TicketCounterHeader } from '../components/art/TicketCounterArt';
import { TrainCarriageBackdrop } from '../components/art/TrainCarriageArt';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { TrainChatModal } from './TrainChatModal';

interface Props {
  onOpenClubEventsOnWheel: (club: { id: string; name: string }) => void;
  onOpenCreateEventForClub: (clubId: string) => void;
}

export const ClubsTicketCounterScreen: React.FC<Props> = ({
  onOpenClubEventsOnWheel,
  onOpenCreateEventForClub,
}) => {
  const { theme } = useTheme();
  const { user } = useAuth();

  const [clubs, setClubs] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Ticket tear-off animation state (~1s, skippable)
  const [tearingClub, setTearingClub] = useState<any>(null);
  const tearTimer = useRef<any>(null);

  // Handed ticket preview (Join / Apply / Enter Platform)
  const [ticketClub, setTicketClub] = useState<any>(null);
  const [applyAnswers, setApplyAnswers] = useState<Record<string, string>>({});
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Selected Club -> Top-Down Platform & Train Screen
  const [activeClub, setActiveClub] = useState<any>(null);
  const [clubForums, setClubForums] = useState<any>(null);
  const [clubEventCount, setClubEventCount] = useState(0);
  const [insideTrainBoard, setInsideTrainBoard] = useState(false);
  const [openForumId, setOpenForumId] = useState<string | null>(null);

  // Create Club (Faculty blank "New Ticket")
  const [showCreateClub, setShowCreateClub] = useState(false);
  const [newClubName, setNewClubName] = useState('');
  const [newClubTagline, setNewClubTagline] = useState('');
  const [newClubDesc, setNewClubDesc] = useState('');
  const [newClubJoinMode, setNewClubJoinMode] = useState<'open' | 'application'>('open');
  const [newClubColor, setNewClubColor] = useState('#0EA5E9');

  // Create Forum modal (inside train departure board)
  const [showCreateForum, setShowCreateForum] = useState(false);
  const [forumName, setForumName] = useState('');
  const [forumVis, setForumVis] = useState<'public' | 'private_visible' | 'private_hidden'>('public');
  const [forumPosting, setForumPosting] = useState<'everyone' | 'admins_only'>('everyone');
  const [inviteLinkToken, setInviteLinkToken] = useState('');

  // Club Management modal (Roles, Applications, Handover, Payment Disabling)
  const [showManage, setShowManage] = useState(false);
  const [clubDetail, setClubDetail] = useState<any>(null);
  const [apps, setApps] = useState<any[]>([]);
  const [collegePeople, setCollegePeople] = useState<any[]>([]);
  const [incomingHandovers, setIncomingHandovers] = useState<any[]>([]);
  const [roleTargetId, setRoleTargetId] = useState('');
  const [roleType, setRoleType] = useState<'student_coordinator' | 'faculty_coordinator' | 'advisor'>('student_coordinator');
  const [customTitle, setCustomTitle] = useState('Secretary');
  const [handoverToId, setHandoverToId] = useState('');

  const loadClubs = useCallback(async () => {
    setLoading(true);
    try {
      const q = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
      const rows = await apiRequest<any[]>(`/api/clubs${q}`);
      setClubs(rows);
      if (user?.role === 'faculty_management') {
        apiRequest<any[]>('/api/clubs/handovers/incoming').then(setIncomingHandovers).catch(() => {});
      }
    } catch {
      setClubs([]);
    } finally {
      setLoading(false);
    }
  }, [search, user?.role]);

  useEffect(() => {
    loadClubs();
  }, [loadClubs]);

  const finishTearAndShowTicket = (club: any) => {
    if (tearTimer.current) clearTimeout(tearTimer.current);
    setTearingClub(null);
    setApplyAnswers({});
    setStatusBanner(null);
    setTicketClub(club);
  };

  const handleSelectClubBunch = (club: any) => {
    apiRequest(`/api/clubs/${club.id}/visit`, { method: 'POST' }).catch(() => {});
    setTearingClub(club);
    tearTimer.current = setTimeout(() => {
      finishTearAndShowTicket(club);
    }, 1350);
  };

  const enterClubPlatform = async (club: any) => {
    setTicketClub(null);
    setActiveClub(club);
    setInsideTrainBoard(false);
    try {
      const [forumsData, evs, detail] = await Promise.all([
        apiRequest(`/api/clubs/${club.id}/forums`),
        apiRequest<any[]>(`/api/events?club_id=${club.id}`),
        apiRequest(`/api/clubs/${club.id}`),
      ]);
      setClubForums(forumsData);
      setClubEventCount(evs.length);
      setClubDetail(detail);
    } catch {}
  };

  const openManageModal = async () => {
    if (!activeClub) return;
    setShowManage(true);
    try {
      const [detail, people] = await Promise.all([
        apiRequest(`/api/clubs/${activeClub.id}`),
        apiRequest<any[]>('/api/chats/users/search?q='),
      ]);
      setClubDetail(detail);
      setCollegePeople(people);
      if (['faculty_coordinator', 'student_coordinator', 'advisor'].includes(detail.my_role)) {
        const a = await apiRequest<any[]>(`/api/clubs/${activeClub.id}/applications`);
        setApps(a);
      }
    } catch {}
  };

  const refreshForums = async () => {
    if (!activeClub) return;
    const f = await apiRequest(`/api/clubs/${activeClub.id}/forums`);
    setClubForums(f);
  };

  const totalForumsCount =
    (clubForums?.public?.length || 0) +
    (clubForums?.private_visible?.length || 0) +
    (clubForums?.private_hidden?.length || 0);

  // VIEW B: INSIDE A SELECTED CLUB -> TOP-DOWN PLATFORM & TRAIN OR STATION DEPARTURE BOARD
  if (activeClub) {
    const isCoord = ['faculty_coordinator', 'student_coordinator'].includes(clubDetail?.my_role || activeClub.my_role);
    const isFacCoord = (clubDetail?.my_role || activeClub.my_role) === 'faculty_coordinator';

    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, position: 'relative' }}>
        {!insideTrainBoard ? (
          /* FULL-SCREEN EDGE-TO-EDGE 40/60 RAILWAY PLATFORM & VINTAGE STEAM EXPRESS (Part 15) */
          <View style={{ flex: 1 }}>
            <PlatformTrainTopView
              isDark={theme.isDark}
              clubName={activeClub.name}
              accentColor={activeClub.accent_color || '#0EA5E9'}
              forumCount={totalForumsCount}
              eventCount={clubEventCount}
              clubMetaSummary={`${activeClub.member_count} members · ${clubDetail?.my_custom_title || clubDetail?.my_role || 'Visitor'}${activeClub.payments_disabled ? ' · Free Events' : ''}`}
              onOpenForums={() => {
                SpatialAudio.playSplitFlapClack();
                setInsideTrainBoard(true);
              }}
              onOpenEvents={() => onOpenClubEventsOnWheel({ id: activeClub.id, name: activeClub.name })}
            />
          </View>
        ) : (
          /* INSIDE THE LUXURY 3D CARRIAGE -> ANIMATED SPLIT-FLAP FORUM DEPARTURE BOARD */
          <View style={{ flex: 1, position: 'relative' }}>
            <TrainCarriageBackdrop isDark={theme.isDark} paused={Boolean(openForumId)} />
            <ScrollView
              contentContainerStyle={{
                padding: 16,
                paddingTop: Platform.OS === 'ios' ? 116 : 94,
                paddingBottom: 110,
                maxWidth: 640,
                width: '100%',
                alignSelf: 'center',
                gap: 14,
              }}
            >
              <LiquidGlassCard
                isDark
                radius={24}
                accentBorder="rgba(245, 158, 11, 0.55)"
                contentStyle={{ padding: 16 }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 8 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="train" size={16} color="#FBBF24" />
                      <Text style={{ color: '#FDE68A', fontWeight: '900', letterSpacing: 1.2, fontSize: 10 }}>
                        EXPRESS DEPARTURE BOARD
                      </Text>
                    </View>
                    <SplitFlapText text={`${activeClub.name} FORUMS`} maxChars={18} size={11} />
                  </View>
                  {isCoord && (
                    <TouchableOpacity
                      onPress={() => setShowCreateForum(true)}
                      style={{ backgroundColor: '#F59E0B', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10 }}
                    >
                      <Text style={{ color: '#0F172A', fontWeight: '900', fontSize: 11 }}>+ NEW</Text>
                    </TouchableOpacity>
                  )}
                </View>

              {[
                { key: 'public', label: 'PUBLIC FORUMS (ALL COLLEGE)', color: '#38BDF8' },
                { key: 'private_visible', label: 'PRIVATE FORUMS (MEMBERS & INVITEES)', color: '#FBBF24' },
                { key: 'private_hidden', label: 'HIDDEN FORUMS (INVITE-ONLY)', color: '#F472B6' },
              ].map((sec) => {
                const list = clubForums?.[sec.key] || [];
                return (
                  <View key={sec.key} style={{ marginBottom: 12 }}>
                    <Text style={{ color: sec.color, fontSize: 10, fontWeight: '900', letterSpacing: 1.2, marginBottom: 6 }}>
                      {sec.label}
                    </Text>
                    {list.length === 0 ? (
                      <Text style={{ color: '#64748B', fontSize: 12, paddingLeft: 4 }}>No accessible forums in this track.</Text>
                    ) : (
                      list.map((f: any) => (
                        <TouchableOpacity
                          key={f.id}
                          onPress={() => setOpenForumId(f.id)}
                          style={styles.boardRow}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: '#F8FAFC', fontWeight: '800', fontSize: 14 }}>{f.name}</Text>
                            <Text style={{ color: '#94A3B8', fontSize: 11.5 }} numberOfLines={1}>
                              {f.last_message || f.description || (f.posting_mode === 'admins_only' ? 'Admins only' : 'Open chat')}
                            </Text>
                          </View>
                          {f.unread_count > 0 && (
                            <View style={styles.unreadPill}>
                              <Text style={{ color: '#0F172A', fontWeight: '900', fontSize: 11 }}>{f.unread_count}</Text>
                            </View>
                          )}
                          <Ionicons name="chevron-forward" size={18} color="#FBBF24" />
                        </TouchableOpacity>
                      ))
                    )}
                  </View>
                );
              })}

              {/* Join Private Visible Forum via Invite Link Token */}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#1E293B' }}>
                <TextInput
                  value={inviteLinkToken}
                  onChangeText={setInviteLinkToken}
                  placeholder="Have a forum invite code?"
                  placeholderTextColor="#64748B"
                  style={{ flex: 1, backgroundColor: '#1E293B', color: '#F8FAFC', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 12.5 }}
                />
                <TouchableOpacity
                  style={{ backgroundColor: '#38BDF8', paddingHorizontal: 14, borderRadius: 10, justifyContent: 'center' }}
                  onPress={async () => {
                    if (!inviteLinkToken.trim()) return;
                    try {
                      await apiRequest(`/api/forums/join-by-link/${inviteLinkToken.trim()}`, { method: 'POST' });
                      setInviteLinkToken('');
                      refreshForums();
                    } catch (e: any) {
                      setStatusBanner(e.message);
                    }
                  }}
                >
                  <Text style={{ color: '#0F172A', fontWeight: '900', fontSize: 12 }}>Join</Text>
                </TouchableOpacity>
              </View>
              </LiquidGlassCard>
            </ScrollView>
          </View>
        )}

        {/* Floating Safe-Area Liquid Glass Top Bar (never crops the edge-to-edge 3D railway world!) */}
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: Platform.OS === 'ios' ? 54 : 32,
            left: 12,
            right: 12,
            zIndex: 40,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            maxWidth: 680,
            alignSelf: 'center',
          }}
        >
          <LiquidGlassPill
            isDark={theme.isDark}
            onPress={() => {
              if (insideTrainBoard) {
                setInsideTrainBoard(false);
              } else {
                setActiveClub(null);
                loadClubs();
              }
            }}
            style={{ width: 40, height: 40, paddingHorizontal: 0, borderRadius: 20 }}
            accessibilityLabel="Back"
          >
            <Ionicons name="arrow-back" size={20} color={theme.text} />
          </LiquidGlassPill>

          <LiquidGlassPill isDark={theme.isDark} style={{ flex: 1, justifyContent: 'flex-start', paddingHorizontal: 12, paddingVertical: 6 }}>
            <View style={{ minWidth: 0, flex: 1 }}>
              <Text style={{ fontSize: 9.5, fontWeight: '900', color: activeClub.accent_color || '#FBBF24', letterSpacing: 1.0 }} numberOfLines={1}>
                {insideTrainBoard ? 'LUXURY CARRIAGE · DEPARTURE BOARD' : '40/60 STATION PLATFORM · 3D'}
              </Text>
              <Text style={{ fontSize: 15.5, fontWeight: '900', color: theme.text }} numberOfLines={1}>
                {activeClub.name}
              </Text>
            </View>
          </LiquidGlassPill>

          {isCoord && (
            <LiquidGlassPill
              isDark={theme.isDark}
              active
              activeColor="#059669"
              onPress={() => onOpenCreateEventForClub(activeClub.id)}
              style={{ paddingHorizontal: 10, paddingVertical: 7 }}
            >
              <Ionicons name="add" size={15} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Event</Text>
            </LiquidGlassPill>
          )}
          {(clubDetail?.my_role || activeClub.my_role) && (
            <LiquidGlassPill
              isDark={theme.isDark}
              onPress={openManageModal}
              style={{ paddingHorizontal: 10, paddingVertical: 7 }}
            >
              <Ionicons name="settings-outline" size={15} color={theme.primary} />
              <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 11 }}>Club</Text>
            </LiquidGlassPill>
          )}
        </View>

        {/* Section 12.5: Train Carriage Chat Modal */}
        <TrainChatModal
          forumId={openForumId}
          clubMembers={clubDetail?.members || []}
          onClose={() => {
            setOpenForumId(null);
            refreshForums();
          }}
        />

        {/* Create Forum Modal */}
        <Modal visible={showCreateForum} transparent animationType="slide" onRequestClose={() => setShowCreateForum(false)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
              <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text, marginBottom: 12 }}>Create Train Forum</Text>
              <TextInput
                value={forumName}
                onChangeText={setForumName}
                placeholder="Forum Name (e.g. Hospitality Crew)"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
              />
              <Text style={{ fontSize: 11, fontWeight: '800', color: theme.textMuted, marginTop: 10, marginBottom: 6 }}>VISIBILITY</Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {(['public', 'private_visible', 'private_hidden'] as const).map((v) => (
                  <TouchableOpacity
                    key={v}
                    onPress={() => setForumVis(v)}
                    style={[styles.selChip, { backgroundColor: forumVis === v ? theme.primary : theme.card, borderColor: theme.border }]}
                  >
                    <Text style={{ color: forumVis === v ? '#FFF' : theme.text, fontWeight: '800', fontSize: 11 }}>
                      {v === 'public' ? 'Public' : v === 'private_visible' ? 'Private Visible' : 'Hidden'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={{ fontSize: 11, fontWeight: '800', color: theme.textMuted, marginTop: 10, marginBottom: 6 }}>POSTING</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['everyone', 'admins_only'] as const).map((p) => (
                  <TouchableOpacity
                    key={p}
                    onPress={() => setForumPosting(p)}
                    style={[styles.selChip, { backgroundColor: forumPosting === p ? theme.accent : theme.card, borderColor: theme.border }]}
                  >
                    <Text style={{ color: forumPosting === p ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12 }}>
                      {p === 'everyone' ? 'Everyone can post' : 'Admins only'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                <TouchableOpacity style={[styles.btn, { flex: 1, backgroundColor: theme.card }]} onPress={() => setShowCreateForum(false)}>
                  <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, { flex: 1, backgroundColor: theme.primary }]}
                  onPress={async () => {
                    if (!forumName.trim()) return;
                    await apiRequest(`/api/clubs/${activeClub.id}/forums`, {
                      method: 'POST',
                      body: { name: forumName, visibility: forumVis, posting_mode: forumPosting },
                    });
                    setForumName('');
                    setShowCreateForum(false);
                    refreshForums();
                  }}
                >
                  <Text style={{ color: '#FFF', fontWeight: '800' }}>Create</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Club Management Modal (Applications, Roles, Payment Disabling, Handover) */}
        <Modal visible={showManage} animationType="slide" onRequestClose={() => setShowManage(false)}>
          <View style={{ flex: 1, backgroundColor: theme.bg }}>
            <View style={[styles.clubHeader, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
              <TouchableOpacity onPress={() => setShowManage(false)}>
                <Ionicons name="close" size={24} color={theme.text} />
              </TouchableOpacity>
              <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text }}>Manage {activeClub.name}</Text>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
              {statusBanner && (
                <Text style={{ color: theme.primary, fontWeight: '800' }}>{statusBanner}</Text>
              )}

              {/* Faculty-only Payment Disabling */}
              {isFacCoord && (
                <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                  <Text style={{ fontWeight: '900', color: theme.text }}>Faculty Payment Control</Text>
                  <TouchableOpacity
                    style={[styles.btn, { backgroundColor: clubDetail?.payments_disabled ? '#059669' : '#D97706' }]}
                    onPress={async () => {
                      await apiRequest(`/api/clubs/${activeClub.id}/payments`, {
                        method: 'PATCH',
                        body: { payments_disabled: !clubDetail?.payments_disabled },
                      });
                      openManageModal();
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800' }}>
                      {clubDetail?.payments_disabled ? 'Payments Disabled (Tap to Re-Enable)' : 'Disable Payments Club-Wide (All Free)'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Pending Applications (Coordinators approve/reject; Advisor view-only) */}
              {['faculty_coordinator', 'student_coordinator', 'advisor'].includes(clubDetail?.my_role) && (
                <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                  <Text style={{ fontWeight: '900', color: theme.text }}>Membership Applications ({apps.length})</Text>
                  {apps.length === 0 ? (
                    <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>No applications yet.</Text>
                  ) : (
                    apps.map((a) => (
                      <View key={a.id} style={{ borderTopWidth: 1, borderColor: theme.border, paddingTop: 8 }}>
                        <Text style={{ fontWeight: '800', color: theme.text }}>
                          {a.applicant_name} ({a.stream || 'Student'}) — {a.status}
                        </Text>
                        <Text style={{ fontSize: 12, color: theme.textMuted }}>{JSON.stringify(a.answers)}</Text>
                        {a.status === 'pending' && isCoord && (
                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                            <TouchableOpacity
                              style={[styles.miniPill, { backgroundColor: '#059669' }]}
                              onPress={async () => {
                                await apiRequest(`/api/clubs/${activeClub.id}/applications/${a.id}/decision`, {
                                  method: 'POST',
                                  body: { decision: 'approved' },
                                });
                                openManageModal();
                              }}
                            >
                              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Approve</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.miniPill, { backgroundColor: '#DC2626' }]}
                              onPress={async () => {
                                await apiRequest(`/api/clubs/${activeClub.id}/applications/${a.id}/decision`, {
                                  method: 'POST',
                                  body: { decision: 'rejected', review_note: 'Not selected this cycle' },
                                });
                                openManageModal();
                              }}
                            >
                              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Reject</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    ))
                  )}
                </View>
              )}

              {/* Appoint Roles (Faculty Coordinator Only!) */}
              {isFacCoord && (
                <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                  <Text style={{ fontWeight: '900', color: theme.text }}>Appoint Role / Custom Title</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {collegePeople.slice(0, 12).map((p) => (
                      <TouchableOpacity
                        key={p.id}
                        onPress={() => setRoleTargetId(p.id)}
                        style={[styles.selChip, { backgroundColor: roleTargetId === p.id ? theme.primary : theme.bgElevated, borderColor: theme.border }]}
                      >
                        <Text style={{ color: roleTargetId === p.id ? '#FFF' : theme.text, fontSize: 11.5, fontWeight: '700' }}>
                          {p.name} ({p.role === 'student' ? 'Stu' : 'Fac'})
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {(['student_coordinator', 'faculty_coordinator', 'advisor'] as const).map((r) => (
                      <TouchableOpacity
                        key={r}
                        onPress={() => setRoleType(r)}
                        style={[styles.selChip, { backgroundColor: roleType === r ? theme.accent : theme.bgElevated, borderColor: theme.border }]}
                      >
                        <Text style={{ color: roleType === r ? '#FFF' : theme.text, fontSize: 11, fontWeight: '800' }}>{r.replace('_', ' ')}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TextInput
                    value={customTitle}
                    onChangeText={setCustomTitle}
                    placeholder="Custom Title (e.g. Club Head, Joint Secretary)"
                    placeholderTextColor={theme.textMuted}
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />
                  <TouchableOpacity
                    style={[styles.btn, { backgroundColor: theme.primary }]}
                    onPress={async () => {
                      if (!roleTargetId) return;
                      try {
                        await apiRequest(`/api/clubs/${activeClub.id}/roles`, {
                          method: 'POST',
                          body: { user_id: roleTargetId, role: roleType, custom_title: customTitle },
                        });
                        setStatusBanner('Role appointed!');
                        openManageModal();
                      } catch (e: any) {
                        setStatusBanner(e.message);
                      }
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800' }}>Assign Club Role</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Faculty Coordinator Handover & Leave Club */}
              <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
                <Text style={{ fontWeight: '900', color: theme.text }}>Members ({clubDetail?.members?.length || 0}) & Handover</Text>
                {(clubDetail?.members || []).map((m: any) => (
                  <Text key={m.user_id} style={{ color: theme.textMuted, fontSize: 12.5 }}>
                    • {m.name} — {m.custom_title || m.role}
                  </Text>
                ))}
                {isFacCoord && (
                  <View style={{ gap: 6, marginTop: 8 }}>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: theme.text }}>Handover to Another Faculty:</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {collegePeople
                        .filter((p) => p.role === 'faculty_management')
                        .map((f) => (
                          <TouchableOpacity
                            key={f.id}
                            onPress={() => setHandoverToId(f.id)}
                            style={[styles.selChip, { backgroundColor: handoverToId === f.id ? theme.primary : theme.bgElevated, borderColor: theme.border }]}
                          >
                            <Text style={{ color: handoverToId === f.id ? '#FFF' : theme.text, fontSize: 12 }}>{f.name}</Text>
                          </TouchableOpacity>
                        ))}
                    </ScrollView>
                    <TouchableOpacity
                      style={[styles.btn, { backgroundColor: theme.accent }]}
                      onPress={async () => {
                        if (!handoverToId) return;
                        try {
                          await apiRequest(`/api/clubs/${activeClub.id}/handover`, {
                            method: 'POST',
                            body: { to_user_id: handoverToId },
                          });
                          setStatusBanner('Handover sent! Once accepted, you will be released.');
                          openManageModal();
                        } catch (e: any) {
                          setStatusBanner(e.message);
                        }
                      }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '800' }}>Send Handover Request</Text>
                    </TouchableOpacity>
                  </View>
                )}
                <TouchableOpacity
                  style={[styles.btn, { backgroundColor: 'rgba(220,38,38,0.14)', marginTop: 6 }]}
                  onPress={async () => {
                    try {
                      await apiRequest(`/api/clubs/${activeClub.id}/leave`, { method: 'POST' });
                      setShowManage(false);
                      setActiveClub(null);
                      loadClubs();
                    } catch (e: any) {
                      setStatusBanner(e.message);
                    }
                  }}
                >
                  <Text style={{ color: '#DC2626', fontWeight: '800' }}>Leave Club</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </Modal>
      </View>
    );
  }

  // VIEW A: SECTION 12.3 CLUBS PAGE — GRAND STATION TICKET COUNTER TABLE
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TicketCounterHeader
        isDark={theme.isDark}
        tearingClubName={tearingClub?.name || null}
        tearingColor={tearingClub?.accent_color || '#0EA5E9'}
        onSkipTear={() => tearingClub && finishTearAndShowTicket(tearingClub)}
      />

      <ScrollView contentContainerStyle={styles.counterBody}>
        {/* Incoming Faculty Handover Requests Banner */}
        {incomingHandovers.map((h) => (
          <View key={h.id} style={[styles.handoverCard, { backgroundColor: theme.card, borderColor: '#F59E0B' }]}>
            <Text style={{ fontWeight: '900', color: theme.text }}>
              Incoming Coordinator Handover: {h.club_name}
            </Text>
            <Text style={{ fontSize: 12, color: theme.textMuted }}>From {h.from_user_name}</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <TouchableOpacity
                style={[styles.miniPill, { backgroundColor: '#059669' }]}
                onPress={async () => {
                  await apiRequest(`/api/clubs/${h.club_id}/handover/${h.id}/respond`, {
                    method: 'POST',
                    body: { decision: 'accepted' },
                  });
                  loadClubs();
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Accept Handover</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.miniPill, { backgroundColor: '#DC2626' }]}
                onPress={async () => {
                  await apiRequest(`/api/clubs/${h.club_id}/handover/${h.id}/respond`, {
                    method: 'POST',
                    body: { decision: 'declined' },
                  });
                  loadClubs();
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Decline</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}

        {/* Search Counter */}
        <View style={[styles.searchBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Ionicons name="search" size={18} color={theme.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search club tickets..."
            placeholderTextColor={theme.textMuted}
            style={{ flex: 1, color: theme.text, fontSize: 14, paddingVertical: 10 }}
          />
        </View>

        <Text style={{ fontSize: 11, fontWeight: '900', color: theme.textMuted, letterSpacing: 1.1, marginBottom: 10 }}>
          TAP A TICKET BUNCH ON THE COUNTER · RECENTLY VISITED ON TOP
        </Text>

        {loading ? (
          <ActivityIndicator size="large" color={theme.primary} style={{ marginTop: 28 }} />
        ) : (
          <View style={styles.ticketGrid}>
            {/* Blank "New Ticket" Stack ONLY for Faculty & Management */}
            {user?.role === 'faculty_management' && (
              <TouchableOpacity
                onPress={() => setShowCreateClub(true)}
                style={[styles.newTicketCard, { borderColor: theme.accent, backgroundColor: theme.card }]}
              >
                <Ionicons name="add-circle-outline" size={32} color={theme.accent} />
                <Text style={{ fontWeight: '900', color: theme.text, marginTop: 6 }}>New Ticket</Text>
                <Text style={{ fontSize: 11, color: theme.textMuted, textAlign: 'center', marginTop: 2 }}>
                  Create a new club
                </Text>
              </TouchableOpacity>
            )}

            {/* Club Ticket Bunches */}
            {clubs.map((club) => {
              const color = club.accent_color || '#0EA5E9';
              return (
                <TouchableOpacity
                  key={club.id}
                  activeOpacity={0.86}
                  onPress={() => handleSelectClubBunch(club)}
                  style={styles.bunchWrapper}
                >
                  {/* Layered paper stack depth behind the top ticket */}
                  <View style={[styles.stackLayer2, { backgroundColor: color, opacity: 0.25 }]} />
                  <View style={[styles.stackLayer1, { backgroundColor: color, opacity: 0.45 }]} />

                  {/* Top Perforated Ticket in the Bunch */}
                  <View style={[styles.topTicket, { backgroundColor: theme.card, borderColor: color }]}>
                    <View style={[styles.ticketStripe, { backgroundColor: color }]}>
                      <Text style={{ color: '#FFF', fontSize: 9.5, fontWeight: '900', letterSpacing: 1 }}>
                        {club.category.toUpperCase()} · {club.join_mode === 'open' ? 'OPEN' : 'APPLY'}
                      </Text>
                      {club.my_role && (
                        <Ionicons name="checkmark-circle" size={14} color="#FFF" />
                      )}
                    </View>
                    <View style={{ padding: 12 }}>
                      <Text style={{ fontSize: 15, fontWeight: '900', color: theme.text }} numberOfLines={2}>
                        {club.name}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 4 }} numberOfLines={2}>
                        {club.tagline || club.description}
                      </Text>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 10 }}>
                        <Text style={{ fontSize: 10.5, fontWeight: '800', color, flexShrink: 0 }} numberOfLines={1}>
                          {club.member_count} {club.member_count === 1 ? 'member' : 'members'}
                        </Text>
                        <Text
                          style={{ fontSize: 10.5, fontWeight: '800', color: theme.textMuted, flexShrink: 1, textAlign: 'right' }}
                          numberOfLines={1}
                        >
                          {club.my_custom_title || (club.my_role ? club.my_role.replace('_', ' ') : 'Ticket →')}
                        </Text>
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Handed Torn Ticket Action Sheet (Join / Apply / Enter Club Platform) */}
      <Modal visible={Boolean(ticketClub)} transparent animationType="fade" onRequestClose={() => setTicketClub(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: ticketClub?.accent_color || theme.primary, borderWidth: 2 }]}>
            <Text style={{ fontSize: 10, fontWeight: '900', color: ticketClub?.accent_color || theme.primary, letterSpacing: 1.4 }}>
              TORN CLUB TICKET · ADMIT ONE
            </Text>
            <Text style={{ fontSize: 22, fontWeight: '900', color: theme.text, marginTop: 4 }}>{ticketClub?.name}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 4, lineHeight: 19 }}>
              {ticketClub?.description}
            </Text>

            {statusBanner && <Text style={{ color: theme.success, fontWeight: '800', marginTop: 8 }}>{statusBanner}</Text>}

            {/* Application Questions if club is members-only by application & student hasn't joined */}
            {ticketClub && !ticketClub.my_role && ticketClub.join_mode === 'application' && user?.role === 'student' && (
              <View style={{ gap: 8, marginTop: 12 }}>
                {(ticketClub.application_form_schema?.length > 0
                  ? ticketClub.application_form_schema
                  : [{ key: 'why', label: 'Why would you like to join this club?' }]
                ).map((q: any) => (
                  <View key={q.key}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text, marginBottom: 4 }}>{q.label}</Text>
                    <TextInput
                      value={applyAnswers[q.key] || ''}
                      onChangeText={(t) => setApplyAnswers((p) => ({ ...p, [q.key]: t }))}
                      placeholder="Write your response..."
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
                    />
                  </View>
                ))}
              </View>
            )}

            <View style={{ gap: 8, marginTop: 16 }}>
              {ticketClub && !ticketClub.my_role && user?.role === 'student' && (
                <TouchableOpacity
                  style={[styles.btn, { backgroundColor: ticketClub.accent_color || theme.primary }]}
                  onPress={async () => {
                    try {
                      if (ticketClub.join_mode === 'open') {
                        await apiRequest(`/api/clubs/${ticketClub.id}/join`, { method: 'POST' });
                        setStatusBanner('Welcome! You joined this club.');
                        const updated = { ...ticketClub, my_role: 'member' };
                        setTicketClub(updated);
                        loadClubs();
                      } else {
                        await apiRequest(`/api/clubs/${ticketClub.id}/apply`, {
                          method: 'POST',
                          body: { answers: applyAnswers },
                        });
                        setStatusBanner('Application submitted! Coordinators will review it soon.');
                        loadClubs();
                      }
                    } catch (e: any) {
                      setStatusBanner(e.message);
                    }
                  }}
                >
                  <Text style={{ color: '#FFF', fontWeight: '900' }}>
                    {ticketClub.join_mode === 'open' ? 'Join Club Instantly' : 'Submit Membership Application'}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.btn, { backgroundColor: theme.primary }]}
                onPress={() => ticketClub && enterClubPlatform(ticketClub)}
              >
                <Text style={{ color: '#FFF', fontWeight: '900' }}>Step onto Club Platform & Train →</Text>
              </TouchableOpacity>

              <TouchableOpacity style={{ alignSelf: 'center', padding: 6 }} onPress={() => setTicketClub(null)}>
                <Text style={{ color: theme.textMuted, fontWeight: '700' }}>Back to Ticket Counter</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Create New Club Modal (Faculty/Management Only) */}
      <Modal visible={showCreateClub} transparent animationType="slide" onRequestClose={() => setShowCreateClub(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.bgElevated, borderColor: theme.border, gap: 10 }]}>
            <Text style={{ fontSize: 19, fontWeight: '900', color: theme.text }}>Print New Club Ticket</Text>
            <TextInput
              value={newClubName}
              onChangeText={setNewClubName}
              placeholder="Club Name"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
            <TextInput
              value={newClubTagline}
              onChangeText={setNewClubTagline}
              placeholder="Short Tagline"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
            />
            <TextInput
              value={newClubDesc}
              onChangeText={setNewClubDesc}
              placeholder="Description"
              multiline
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card, minHeight: 70 }]}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['open', 'application'] as const).map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => setNewClubJoinMode(m)}
                  style={[styles.selChip, { flex: 1, alignItems: 'center', backgroundColor: newClubJoinMode === m ? theme.primary : theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ color: newClubJoinMode === m ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12 }}>
                    {m === 'open' ? 'Open Joining' : 'By Application'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['#0EA5E9', '#8B5CF6', '#EC4899', '#10B981', '#F59E0B'].map((c) => (
                <TouchableOpacity
                  key={c}
                  onPress={() => setNewClubColor(c)}
                  style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c, borderWidth: newClubColor === c ? 3 : 0, borderColor: '#FFF' }}
                />
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity style={[styles.btn, { flex: 1, backgroundColor: theme.card }]} onPress={() => setShowCreateClub(false)}>
                <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btn, { flex: 1, backgroundColor: theme.primary }]}
                onPress={async () => {
                  if (!newClubName.trim()) return;
                  await apiRequest('/api/clubs', {
                    method: 'POST',
                    body: {
                      name: newClubName,
                      tagline: newClubTagline,
                      description: newClubDesc,
                      join_mode: newClubJoinMode,
                      accent_color: newClubColor,
                    },
                  });
                  setNewClubName('');
                  setShowCreateClub(false);
                  loadClubs();
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '900' }}>Create Club</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  counterBody: { padding: 16, paddingBottom: 110, maxWidth: 640, width: '100%', alignSelf: 'center' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, marginBottom: 12 },
  ticketGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  bunchWrapper: { width: '47.5%', minWidth: 155, position: 'relative', marginBottom: 6 },
  stackLayer2: { position: 'absolute', top: 8, left: 6, right: -4, bottom: -6, borderRadius: 16 },
  stackLayer1: { position: 'absolute', top: 4, left: 3, right: -2, bottom: -3, borderRadius: 16 },
  topTicket: { borderRadius: 16, borderWidth: 1.5, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, elevation: 5 },
  ticketStripe: { paddingHorizontal: 10, paddingVertical: 6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  newTicketCard: {
    width: '47.5%',
    minWidth: 155,
    minHeight: 132,
    borderRadius: 16,
    borderWidth: 2,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 14,
  },
  clubHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 56, paddingBottom: 14, paddingHorizontal: 16, borderBottomWidth: 1 },
  miniPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  infoCard: { borderRadius: 20, padding: 16, borderWidth: 1 },
  metaTag: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, fontSize: 11.5, fontWeight: '800', overflow: 'hidden' },
  departureBoard: { borderRadius: 22, padding: 16, borderWidth: 2 },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1E293B',
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
  },
  unreadPill: { backgroundColor: '#FBBF24', minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  handoverCard: { borderRadius: 16, padding: 14, borderWidth: 1.5, marginBottom: 12 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.84)', justifyContent: 'center', padding: 18 },
  modalCard: {
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 24,
    elevation: 16,
  },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  selChip: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  btn: { paddingVertical: 13, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
