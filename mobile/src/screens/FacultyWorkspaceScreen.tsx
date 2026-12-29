import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, formatCollegeTime, getUserTimezone } from '../api/http';
import { clubsApi } from '../api/services/clubsApi';
import { eventsApi } from '../api/services/eventsApi';
import type { ClubHandoverOut, ClubRoleInvitationOut } from '../api/types';
import { LiquidGlassCard } from '../components/LiquidGlass';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { useTheme } from '../theme/ThemeContext';

interface FacultyOverviewData {
  clubs: Array<{
    id: string;
    name: string;
    roles: string[];
    event_count: number;
    upcoming_event_count: number;
    confirmed_registrations: number;
  }>;
  totals: {
    clubs_count: number;
    events_count: number;
    upcoming_events_count: number;
    fests_count: number;
    confirmed_registrations: number;
    pending_payment_registrations: number;
    waitlist_offered_registrations: number;
    waitlisted_registrations: number;
    cancelled_registrations: number;
    refunded_registrations: number;
    attended_count: number;
    total_registration_records: number;
  };
  events: Array<{
    id: string;
    title: string;
    category: string;
    club_id: string;
    club_name: string;
    venue: string;
    start_at: string;
    end_at: string;
    is_upcoming: boolean;
    is_published: boolean;
    is_paid: boolean;
    capacity: number;
    confirmed_registrations: number;
    attended_count: number;
    waitlisted_registrations: number;
  }>;
  fests: Array<{
    id: string;
    name: string;
    start_at: string;
    end_at: string;
    is_upcoming: boolean;
    sub_event_count: number;
  }>;
}

interface Props {
  onOpenEvent: (eventId: string) => void;
  onOpenCreateEvent: (clubId?: string) => void;
  onOpenFests: () => void;
  onOpenClubs: () => void;
  refreshTick: number;
}

/**
 * 2D Liquid Glass Faculty Workspace (replaces Wallet tab for `faculty` role, matching Backend V1
 * `GET /api/v1/events/faculty/overview` aggregate-count club activity design).
 * Strictly scoped to the faculty member's coordinated/advised clubs; zero revenue or PII leakage.
 */
export const FacultyWorkspaceScreen: React.FC<Props> = ({
  onOpenEvent,
  onOpenCreateEvent,
  onOpenFests,
  onOpenClubs,
  refreshTick,
}) => {
  const { theme } = useTheme();
  const { user, offlineMode } = useAuth();
  const { domainTicks, refreshResponsibilities } = useSync();
  const tz = getUserTimezone(user);

  const [overview, setOverview] = useState<FacultyOverviewData | null>(null);
  const [roleInvites, setRoleInvites] = useState<ClubRoleInvitationOut[]>([]);
  const [handovers, setHandovers] = useState<ClubHandoverOut[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user || (user.role !== 'faculty' && user.role !== 'college_admin')) return;
    setLoading(true);
    setError(null);
    try {
      const [ov, invs, hos] = await Promise.all([
        eventsApi.getFacultyActivityOverview(),
        clubsApi.listMyRoleInvitations().catch(() => [] as ClubRoleInvitationOut[]),
        clubsApi.listIncomingHandovers().catch(() => [] as ClubHandoverOut[]),
      ]);
      setOverview(ov);
      setRoleInvites(invs.filter((i) => i.status === 'pending'));
      setHandovers(hos.filter((h) => h.status === 'pending'));
    } catch (e: any) {
      setError(
        e instanceof ApiError && e.isNetworkError
          ? 'You appear to be offline. Connect to load your Faculty Workspace.'
          : e?.message || 'Could not load Faculty Workspace.'
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load, refreshTick, domainTicks.events, domainTicks.clubs, domainTicks.responsibilities]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={theme.primary} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <View>
          <Text style={{ fontSize: 11, fontWeight: '900', color: theme.accent, letterSpacing: 1.2 }}>
            FACULTY WORKSPACE · {tz}
          </Text>
          <Text style={{ fontSize: 27, fontWeight: '900', color: theme.text }}>Club Activity</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity
            onPress={onOpenFests}
            style={[styles.pillBtn, { backgroundColor: 'rgba(124,58,237,0.16)' }]}
          >
            <Ionicons name="sparkles" size={14} color="#7C3AED" />
            <Text style={{ color: '#7C3AED', fontWeight: '900', fontSize: 12 }}>Fests</Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={offlineMode}
            onPress={() => onOpenCreateEvent()}
            style={[styles.pillBtn, { backgroundColor: theme.primary }]}
          >
            <Ionicons name="add" size={16} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>Event</Text>
          </TouchableOpacity>
        </View>
      </View>

      {banner && (
        <View style={[styles.msgBox, { borderColor: '#059669', backgroundColor: 'rgba(5,150,105,0.12)' }]}>
          <Text style={{ color: theme.success, fontWeight: '800', fontSize: 12.5 }}>{banner}</Text>
        </View>
      )}

      {error && (
        <LiquidGlassCard isDark={theme.isDark} radius={18} contentStyle={{ padding: 14, gap: 6 }}>
          <Text style={{ color: theme.danger, fontWeight: '800', fontSize: 13 }}>{error}</Text>
          <TouchableOpacity onPress={load}>
            <Text style={{ color: theme.primary, fontWeight: '900' }}>Retry</Text>
          </TouchableOpacity>
        </LiquidGlassCard>
      )}

      {/* Pending Role Invitations & Handovers */}
      {roleInvites.map((inv) => (
        <LiquidGlassCard key={inv.id} isDark={theme.isDark} radius={18} accentBorder="#38BDF8" contentStyle={{ padding: 14, gap: 8 }}>
          <Text style={{ fontWeight: '900', color: theme.text }}>
            Club Role Invitation: {inv.club_name || 'Club'} ({inv.custom_title || inv.role.replace(/_/g, ' ')})
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={async () => {
                await clubsApi.respondRoleInvitation(inv.id, 'accepted');
                setBanner('Role invitation accepted!');
                await Promise.all([load(), refreshResponsibilities()]);
              }}
              style={[styles.miniBtn, { backgroundColor: '#059669' }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Accept</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                await clubsApi.respondRoleInvitation(inv.id, 'declined');
                setBanner('Role invitation declined.');
                await load();
              }}
              style={[styles.miniBtn, { backgroundColor: '#DC2626' }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Decline</Text>
            </TouchableOpacity>
          </View>
        </LiquidGlassCard>
      ))}

      {handovers.map((h) => (
        <LiquidGlassCard key={h.id} isDark={theme.isDark} radius={18} accentBorder="#F59E0B" contentStyle={{ padding: 14, gap: 8 }}>
          <Text style={{ fontWeight: '900', color: theme.text }}>
            Coordinator Handover: {h.club_name || 'Club'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={async () => {
                await clubsApi.respondHandover(h.club_id, h.id, 'accepted');
                setBanner('Handover accepted!');
                await Promise.all([load(), refreshResponsibilities()]);
              }}
              style={[styles.miniBtn, { backgroundColor: '#059669' }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Accept</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                await clubsApi.respondHandover(h.club_id, h.id, 'declined');
                setBanner('Handover declined.');
                await load();
              }}
              style={[styles.miniBtn, { backgroundColor: '#DC2626' }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Decline</Text>
            </TouchableOpacity>
          </View>
        </LiquidGlassCard>
      ))}

      {loading && !overview ? (
        <ActivityIndicator size="large" color={theme.primary} style={{ marginTop: 32 }} />
      ) : overview ? (
        <>
          {/* Aggregate KPI Row */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[
              { l: 'My Clubs', v: overview.totals.clubs_count, c: theme.primary },
              { l: 'Upcoming', v: overview.totals.upcoming_events_count, c: '#7C3AED' },
              { l: 'Confirmed', v: overview.totals.confirmed_registrations, c: '#059669' },
              { l: 'Attended', v: overview.totals.attended_count, c: '#0EA5E9' },
            ].map((k) => (
              <LiquidGlassCard key={k.l} isDark={theme.isDark} radius={18} style={{ flex: 1, minWidth: 135 }} contentStyle={{ padding: 13 }}>
                <Text style={{ fontSize: 22, fontWeight: '900', color: k.c }}>{k.v}</Text>
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: theme.textMuted }}>{k.l}</Text>
              </LiquidGlassCard>
            ))}
          </View>

          {/* Coordinated / Advised Clubs */}
          <LiquidGlassCard isDark={theme.isDark} radius={22} contentStyle={{ padding: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={[styles.secHead, { color: theme.text }]}>
                Coordinated &amp; Advised Clubs ({overview.clubs.length})
              </Text>
              <TouchableOpacity onPress={onOpenClubs}>
                <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 12 }}>Open Clubs →</Text>
              </TouchableOpacity>
            </View>
            {overview.clubs.length === 0 ? (
              <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>
                You are not yet assigned as a faculty coordinator or advisor for any club.
              </Text>
            ) : (
              overview.clubs.map((c) => (
                <View key={c.id} style={[styles.rowCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '900', color: theme.text, fontSize: 14.5 }}>{c.name}</Text>
                    <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 2 }}>
                      {c.roles.map((r) => r.replace(/_/g, ' ')).join(' · ')} · {c.event_count} events · {c.confirmed_registrations} confirmed
                    </Text>
                  </View>
                  {c.roles.includes('faculty_coordinator') && !offlineMode && (
                    <TouchableOpacity
                      onPress={() => onOpenCreateEvent(c.id)}
                      style={[styles.miniBtn, { backgroundColor: theme.primarySoft }]}
                    >
                      <Text style={{ color: theme.primary, fontWeight: '900', fontSize: 11.5 }}>+ Event</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))
            )}
          </LiquidGlassCard>

          {/* Managed Club Events (Aggregate counts only) */}
          <LiquidGlassCard isDark={theme.isDark} radius={22} contentStyle={{ padding: 16, gap: 10 }}>
            <Text style={[styles.secHead, { color: theme.text }]}>Club Events ({overview.events.length})</Text>
            {overview.events.length === 0 ? (
              <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>No club events scheduled yet.</Text>
            ) : (
              overview.events.map((ev) => (
                <TouchableOpacity
                  key={ev.id}
                  onPress={() => onOpenEvent(ev.id)}
                  style={[styles.rowCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '900', color: theme.text, fontSize: 14 }}>{ev.title}</Text>
                    <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 2 }}>
                      {ev.club_name} · {formatCollegeTime(ev.start_at, tz)}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: theme.primary, fontWeight: '800', marginTop: 3 }}>
                      Confirmed {ev.confirmed_registrations}/{ev.capacity} · Attended {ev.attended_count}
                      {ev.waitlisted_registrations > 0 ? ` · Waitlist ${ev.waitlisted_registrations}` : ''}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </TouchableOpacity>
              ))
            )}
          </LiquidGlassCard>
        </>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 50, paddingBottom: 110, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' },
  pillBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  msgBox: { padding: 12, borderRadius: 14, borderWidth: 1 },
  secHead: { fontSize: 15.5, fontWeight: '900' },
  rowCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1 },
  miniBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
});
