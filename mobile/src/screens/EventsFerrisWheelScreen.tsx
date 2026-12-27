import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest, formatCollegeTime, formatRupees } from '../api/client';
import { SpatialAudio } from '../audio/spatialAudio';
import { LiquidGlassCard, LiquidGlassPill } from '../components/LiquidGlass';
import { LondonEye3DView } from '../components/art/LondonEye3DView';
import type { LondonEyeSharedState } from '../graphics3d/scenes/LondonEyeScene';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';

interface Props {
  clubFilter: { id: string; name: string } | null;
  onClearClubFilter: () => void;
  onOpenEvent: (eventId: string) => void;
  onOpenFests: () => void;
  onOpenNotifications: () => void;
  onOpenCreateEvent?: () => void;
  refreshTick: number;
}

const TAGS = ['All', 'Tech', 'Cultural', 'Games', 'Others'];

// Exact Part 12.2 status palette (always paired with readable text label)
const BADGE_COLORS: Record<string, string> = {
  Registered: '#10B981', // Green
  'Filling fast': '#F97316', // Orange
  Waitlist: '#8B5CF6', // Violet
  Bookmarked: '#F59E0B', // Gold
  'Sold out': '#D97706', // Amber
  'Payment in progress': '#7C3AED',
};

const TIME_ARC_PRESETS = [
  { label: '08:30', hour: 8.5, icon: 'partly-sunny-outline' as const, name: 'Morning' },
  { label: '14:30', hour: 14.5, icon: 'sunny-outline' as const, name: 'Afternoon' },
  { label: '18:45', hour: 18.75, icon: 'cloudy-night-outline' as const, name: 'Dusk' },
  { label: '22:00', hour: 22.0, icon: 'moon-outline' as const, name: 'Night' },
];

/**
 * Full 3D London Eye Edge-On Interactive Capsule Discovery World:
 * - White-Silver Morning / Champagne-Gold Night wheel + full London land, roads, embankment & 4 architectural styles.
 * - Selected capsule centered edge-on at ~78% screen width with neighbouring pods peeking above & below.
 * - Liquid Glass controls auto-fade to ~32% while spinning so the 3D London world shines unobstructed.
 * - Includes expandable search, Time-Travel Sun Arc, optional GPU Drone Show, Pod Dive transition,
 *   proportional real-occupancy indicator, loading shimmer, front-view empty state, and error retry.
 */
export const EventsFerrisWheelScreen: React.FC<Props> = ({
  clubFilter,
  onClearClubFilter,
  onOpenEvent,
  onOpenFests,
  onOpenNotifications,
  onOpenCreateEvent,
  refreshTick,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { user } = useAuth();

  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [listMode, setListMode] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [showTimeArc, setShowTimeArc] = useState(false);
  const [timeHour, setTimeHour] = useState<number | null>(null);

  // Filters (identical API contracts & query parameters)
  const [search, setSearch] = useState('');
  const [dateBucket, setDateBucket] = useState<string | null>(null);
  const [tag, setTag] = useState<string>('All');
  const [partType, setPartType] = useState<string | null>(null);
  const [priceFilter, setPriceFilter] = useState<string | null>(null);
  const [availFilter, setAvailFilter] = useState<string | null>(null);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const [activeIdx, setActiveIdx] = useState(0);
  const animVal = useRef(new Animated.Value(0)).current;
  const zoomScale = useRef(new Animated.Value(1)).current;
  const chromeOpacity = useRef(new Animated.Value(1)).current;
  const lastSnappedRef = useRef(0);

  const sceneStateRef = useRef<LondonEyeSharedState>({
    wheelPos: 0,
    eventCount: 0,
    emptyMode: false,
    zoomProgress: 0,
    activeAccentHex: '#FBBF24',
    timeOfDayHour: null,
    activeOccupancyRatio: 0,
    nextDeadlineDateIso: null,
    droneShowKey: 0,
  });

  const setSpinningChrome = useCallback(
    (spinning: boolean) => {
      Animated.timing(chromeOpacity, {
        toValue: spinning ? 0.32 : 1.0,
        duration: spinning ? 140 : 220,
        useNativeDriver: true,
      }).start();
    },
    [chromeOpacity]
  );

  useEffect(() => {
    const sub = animVal.addListener(({ value }) => {
      sceneStateRef.current.wheelPos = value;
      const nearest = Math.max(0, Math.min(Math.max(sceneStateRef.current.eventCount - 1, 0), Math.round(value)));
      if (nearest !== lastSnappedRef.current) {
        lastSnappedRef.current = nearest;
        setActiveIdx(nearest);
        SpatialAudio.playCapsuleSnap();
        if (Platform.OS !== 'web') {
          Haptics.selectionAsync().catch(() => {});
        }
      }
    });
    return () => animVal.removeListener(sub);
  }, [animVal]);

  const spinToIndex = useCallback(
    (targetIdx: number, brisk = false) => {
      if (events.length === 0) return;
      const clamped = Math.max(0, Math.min(events.length - 1, targetIdx));
      if (brisk) {
        Animated.sequence([
          Animated.timing(animVal, { toValue: clamped + 1.6, duration: 240, useNativeDriver: false }),
          Animated.spring(animVal, { toValue: clamped, friction: 8, tension: 62, useNativeDriver: false }),
        ]).start();
      } else {
        Animated.spring(animVal, { toValue: clamped, friction: 8.2, tension: 68, useNativeDriver: false }).start();
      }
    },
    [animVal, events.length]
  );

  const fetchEvents = useCallback(
    async (withBriskSpin = false) => {
      setLoading(true);
      setFetchError(null);
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.append('q', search.trim());
        if (tag !== 'All') params.append('tag', tag);
        if (clubFilter) params.append('club_id', clubFilter.id);
        if (partType) params.append('participation_type', partType);
        if (priceFilter) params.append('free_or_paid', priceFilter);
        if (dateBucket) params.append('date_bucket', dateBucket);
        if (availFilter) params.append('availability', availFilter);
        if (bookmarkedOnly) params.append('bookmarked_only', 'true');
        const rows = await apiRequest<any[]>(`/api/events?${params.toString()}`);
        setEvents(rows);
        sceneStateRef.current.eventCount = rows.length;
        sceneStateRef.current.emptyMode = rows.length === 0;
        // Feed actual next registration deadline from backend into Big Ben Clock Tower hands (never invented!)
        const nextDead = rows.find((r) => r.registration_closes_at || r.start_at);
        sceneStateRef.current.nextDeadlineDateIso = nextDead?.registration_closes_at || nextDead?.start_at || null;
        if (rows.length > 0) {
          animVal.setValue(0);
          sceneStateRef.current.wheelPos = 0;
          lastSnappedRef.current = 0;
          setActiveIdx(0);
          if (withBriskSpin) {
            Animated.sequence([
              Animated.timing(animVal, { toValue: Math.min(rows.length - 1, 1.8), duration: 220, useNativeDriver: false }),
              Animated.spring(animVal, { toValue: 0, friction: 8, tension: 64, useNativeDriver: false }),
            ]).start();
          }
        }
      } catch (err: any) {
        setEvents([]);
        setFetchError(err?.message || 'Unable to load campus events right now.');
        sceneStateRef.current.eventCount = 0;
        sceneStateRef.current.emptyMode = true;
      } finally {
        setLoading(false);
      }
    },
    [search, tag, clubFilter, partType, priceFilter, dateBucket, availFilter, bookmarkedOnly, animVal]
  );

  useEffect(() => {
    fetchEvents(false);
  }, [fetchEvents, refreshTick]);

  const currentEvent = events[activeIdx] || null;

  const resolvedBadge = useMemo(() => {
    if (!currentEvent) return null;
    if (currentEvent.pod_badge) return currentEvent.pod_badge;
    if (currentEvent.seats?.available_seats === 0 && !currentEvent.waitlist_enabled) return 'Sold out';
    if (currentEvent.is_bookmarked) return 'Bookmarked';
    return null;
  }, [currentEvent]);

  useEffect(() => {
    sceneStateRef.current.eventCount = events.length;
    sceneStateRef.current.emptyMode = !loading && events.length === 0;
    const badgeHex = resolvedBadge ? BADGE_COLORS[resolvedBadge] : null;
    sceneStateRef.current.activeAccentHex =
      badgeHex || currentEvent?.club_accent_color || (theme.isDark ? '#FBBF24' : '#0EA5E9');
    const usable = Math.max(currentEvent?.seats?.usable_seats || 0, 1);
    const taken = Math.max(0, usable - (currentEvent?.seats?.available_seats ?? usable));
    sceneStateRef.current.activeOccupancyRatio = Math.min(1, taken / usable);
  }, [events.length, loading, currentEvent, resolvedBadge, theme.isDark]);

  // Sync Time-Travel Sun Arc override into 3D lighting rig
  useEffect(() => {
    sceneStateRef.current.timeOfDayHour = timeHour;
  }, [timeHour]);

  // Finger-following PanResponder with rubber-band ends, velocity momentum & critically damped snap!
  const dragStartPos = useRef(0);
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderGrant: () => {
          setSpinningChrome(true);
          animVal.stopAnimation((val) => {
            dragStartPos.current = val;
          });
        },
        onPanResponderMove: (_, g) => {
          if (events.length <= 1) return;
          const raw = dragStartPos.current - g.dy / 140;
          // Rubber-band elastic resistance past both ends (0 and N-1)
          const maxIdx = events.length - 1;
          let next = raw;
          if (raw < 0) next = raw * 0.28;
          else if (raw > maxIdx) next = maxIdx + (raw - maxIdx) * 0.28;
          animVal.setValue(Math.max(-0.42, Math.min(maxIdx + 0.42, next)));
        },
        onPanResponderRelease: (_, g) => {
          setSpinningChrome(false);
          if (events.length === 0) return;
          const projected = sceneStateRef.current.wheelPos - g.vy * 0.46;
          const snapIdx = Math.max(0, Math.min(events.length - 1, Math.round(projected)));
          Animated.spring(animVal, {
            toValue: snapIdx,
            velocity: -g.vy * 1.35,
            friction: 8.2,
            tension: 66,
            useNativeDriver: false,
          }).start();
        },
        onPanResponderTerminate: () => setSpinningChrome(false),
      }),
    [animVal, events.length, setSpinningChrome]
  );

  const toggleBookmark = async (ev: any) => {
    try {
      await apiRequest(`/api/events/${ev.id}/bookmark`, { method: ev.is_bookmarked ? 'DELETE' : 'POST' });
      setEvents((prev) =>
        prev.map((item) => (item.id === ev.id ? { ...item, is_bookmarked: !item.is_bookmarked } : item))
      );
    } catch {}
  };

  // Pod Dive transition: smoothly flies 3D camera into capsule glass with selective DoF before opening EventDetailModal!
  const handlePodZoomOpen = (eventId: string) => {
    sceneStateRef.current.zoomProgress = 1;
    Animated.sequence([
      Animated.timing(zoomScale, { toValue: 1.07, duration: 210, useNativeDriver: true }),
      Animated.timing(zoomScale, { toValue: 1, duration: 110, useNativeDriver: true }),
    ]).start(() => {
      sceneStateRef.current.zoomProgress = 0;
      onOpenEvent(eventId);
    });
  };

  const triggerDroneShow = () => {
    sceneStateRef.current.droneShowKey = (sceneStateRef.current.droneShowKey || 0) + 1;
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  const hasActiveFilters = Boolean(
    search.trim() || tag !== 'All' || clubFilter || partType || priceFilter || dateBucket || availFilter || bookmarkedOnly
  );

  const clearAllFilters = () => {
    setSearch('');
    setTag('All');
    setPartType(null);
    setPriceFilter(null);
    setDateBucket(null);
    setAvailFilter(null);
    setBookmarkedOnly(false);
    onClearClubFilter();
  };

  const badgeColor = resolvedBadge ? BADGE_COLORS[resolvedBadge] || theme.primary : null;

  // Real proportional occupancy visualization (strictly from backend seats data)
  const occupancyDots = useMemo(() => {
    if (!currentEvent?.seats) return { filled: 0, total: 6 };
    const total = 6;
    const usable = Math.max(currentEvent.seats.usable_seats || 1, 1);
    const taken = Math.max(0, usable - (currentEvent.seats.available_seats ?? usable));
    return { filled: Math.round((taken / usable) * total), total };
  }, [currentEvent]);

  return (
    <View style={styles.root}>
      {/* FULL 3D LONDON EYE, LIVING LONDON WORLD & EDGE-ON CAPSULE VIEWPORT */}
      <LondonEye3DView isDark={theme.isDark} paused={listMode} sharedRef={sceneStateRef} />

      {/* Compact Liquid Glass Top Bar (fades gracefully to 32% while spinning!) */}
      <Animated.View style={[styles.topBar, { opacity: chromeOpacity }]} pointerEvents="box-none">
        <View style={styles.topTitleRow}>
          <LiquidGlassPill isDark={theme.isDark} style={styles.titleGlassPill}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.kicker, { color: theme.isDark ? '#FDE68A' : '#0369A1' }]} numberOfLines={1} ellipsizeMode="tail">
                {user?.college_name?.split(' ').slice(0, 2).join(' ') || 'CAMPUSLINE'} ·{' '}
                {timeHour !== null ? `${String(Math.floor(timeHour)).padStart(2, '0')}:${timeHour % 1 >= 0.5 ? '30' : '00'}` : theme.isDark ? 'GOLD NIGHT' : 'SILVER DAY'}
              </Text>
              <Text style={[styles.screenTitle, { color: theme.text }]} numberOfLines={1} ellipsizeMode="tail">
                {clubFilter ? clubFilter.name : 'Events Wheel'}
              </Text>
            </View>
          </LiquidGlassPill>

          <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center', flexShrink: 0 }}>
            <LiquidGlassPill
              isDark={theme.isDark}
              active
              activeColor="rgba(124, 58, 237, 0.88)"
              onPress={onOpenFests}
              style={{ paddingHorizontal: 8, paddingVertical: 5 }}
              accessibilityLabel="Browse college fests and passes"
            >
              <Ionicons name="sparkles" size={12} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Fests</Text>
            </LiquidGlassPill>

            <LiquidGlassPill
              isDark={theme.isDark}
              onPress={() => setSearchExpanded((v) => !v)}
              active={searchExpanded || search.length > 0}
              style={styles.iconPill}
              accessibilityLabel="Expand search bar"
            >
              <Ionicons name="search" size={15} color={searchExpanded || search.length > 0 ? '#FFF' : theme.text} />
            </LiquidGlassPill>

            {onOpenCreateEvent && (
              <LiquidGlassPill
                isDark={theme.isDark}
                active
                activeColor="#059669"
                onPress={onOpenCreateEvent}
                style={styles.iconPill}
                accessibilityLabel="Create new event"
              >
                <Ionicons name="add" size={17} color="#FFF" />
              </LiquidGlassPill>
            )}

            <LiquidGlassPill
              isDark={theme.isDark}
              onPress={onOpenNotifications}
              style={styles.iconPill}
              accessibilityLabel="Notifications inbox"
            >
              <Ionicons name="notifications-outline" size={15} color={theme.text} />
            </LiquidGlassPill>

            <LiquidGlassPill
              isDark={theme.isDark}
              onPress={() => {
                setTimeHour(null);
                toggleTheme();
              }}
              style={styles.iconPill}
              accessibilityLabel="Toggle day silver or night gold mode"
            >
              <Ionicons name={theme.isDark ? 'sunny' : 'moon'} size={15} color={theme.accent} />
            </LiquidGlassPill>
          </View>
        </View>

        {/* Expandable Liquid Glass Search Bar */}
        {(searchExpanded || search.length > 0) && (
          <LiquidGlassCard isDark={theme.isDark} radius={16} style={{ marginBottom: 8 }} contentStyle={styles.searchInner}>
            <Ionicons name="search" size={16} color={theme.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search events, venues, clubs..."
              placeholderTextColor={theme.textMuted}
              style={{ flex: 1, color: theme.text, fontSize: 13.5, paddingVertical: 8 }}
              accessibilityLabel="Search campus events"
              autoFocus={searchExpanded && search.length === 0}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={17} color={theme.textMuted} />
              </TouchableOpacity>
            )}
          </LiquidGlassCard>
        )}

        {/* Today / This Week / Later + List + Filter + Time-Travel Sun Arc + Drone Show */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stripRow}>
          {[
            { key: null, label: 'All Pods' },
            { key: 'today', label: 'Today' },
            { key: 'this_week', label: 'This week' },
            { key: 'later', label: 'Later' },
          ].map((b) => (
            <LiquidGlassPill
              key={String(b.key)}
              isDark={theme.isDark}
              active={dateBucket === b.key}
              activeColor={theme.primary}
              onPress={() => setDateBucket(b.key)}
              style={{ paddingHorizontal: 12, paddingVertical: 6 }}
            >
              <Text style={{ color: dateBucket === b.key ? '#FFF' : theme.text, fontWeight: '800', fontSize: 11.5 }}>
                {b.label}
              </Text>
            </LiquidGlassPill>
          ))}

          <LiquidGlassPill
            isDark={theme.isDark}
            active={listMode}
            activeColor={theme.primary}
            onPress={() => setListMode((v) => !v)}
            style={{ paddingHorizontal: 10, paddingVertical: 6 }}
            accessibilityLabel={listMode ? 'Switch to 3D Ferris wheel view' : 'Switch to accessible list view'}
          >
            <Ionicons name={listMode ? 'aperture-outline' : 'list'} size={15} color={listMode ? '#FFF' : theme.text} />
            <Text style={{ color: listMode ? '#FFF' : theme.text, fontWeight: '800', fontSize: 11.5 }}>
              {listMode ? '3D' : 'List'}
            </Text>
          </LiquidGlassPill>

          <LiquidGlassPill
            isDark={theme.isDark}
            active={hasActiveFilters}
            activeColor={theme.accent}
            onPress={() => setShowFilters(true)}
            style={{ paddingHorizontal: 10, paddingVertical: 6 }}
            accessibilityLabel="Open event filters"
          >
            <Ionicons name="options" size={15} color={hasActiveFilters ? '#FFF' : theme.text} />
          </LiquidGlassPill>

          <LiquidGlassPill
            isDark={theme.isDark}
            active={showTimeArc || timeHour !== null}
            activeColor="#D97706"
            onPress={() => setShowTimeArc((v) => !v)}
            style={{ paddingHorizontal: 10, paddingVertical: 6 }}
            accessibilityLabel="Time-travel sun arc lighting control"
          >
            <Ionicons name="sunny-outline" size={15} color={showTimeArc || timeHour !== null ? '#FFF' : theme.accent} />
            <Text style={{ color: showTimeArc || timeHour !== null ? '#FFF' : theme.text, fontWeight: '800', fontSize: 11 }}>
              Sun Arc
            </Text>
          </LiquidGlassPill>

          <LiquidGlassPill
            isDark={theme.isDark}
            onPress={triggerDroneShow}
            style={{ paddingHorizontal: 10, paddingVertical: 6 }}
            accessibilityLabel="Launch optional 3D drone light show over Thames"
          >
            <Ionicons name="planet-outline" size={14} color="#FBBF24" />
          </LiquidGlassPill>

          {clubFilter && (
            <LiquidGlassPill
              isDark={theme.isDark}
              active
              activeColor="#F59E0B"
              onPress={onClearClubFilter}
              style={{ paddingHorizontal: 11, paddingVertical: 6 }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11.5 }}>Club: {clubFilter.name}</Text>
              <Ionicons name="close" size={13} color="#FFF" />
            </LiquidGlassPill>
          )}
        </ScrollView>

        {/* Time-Travel Sun Arc Interactive Control (Morning / Afternoon / Dusk / Night + Reset) */}
        {showTimeArc && (
          <LiquidGlassCard isDark={theme.isDark} radius={18} style={{ marginTop: 2 }} contentStyle={styles.sunArcRow}>
            {TIME_ARC_PRESETS.map((p) => {
              const selected = timeHour !== null && Math.abs(timeHour - p.hour) < 1.2;
              return (
                <TouchableOpacity
                  key={p.name}
                  onPress={() => setTimeHour(p.hour)}
                  style={[
                    styles.sunArcBtn,
                    { backgroundColor: selected ? '#F59E0B' : 'rgba(148,163,184,0.16)' },
                  ]}
                >
                  <Ionicons name={p.icon} size={13} color={selected ? '#0F172A' : theme.accent} />
                  <Text style={{ color: selected ? '#0F172A' : theme.text, fontWeight: '800', fontSize: 10.5 }}>
                    {p.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              onPress={() => {
                setTimeHour(null);
                setShowTimeArc(false);
              }}
              style={[styles.sunArcBtn, { backgroundColor: theme.primarySoft }]}
            >
              <Text style={{ color: theme.primary, fontWeight: '900', fontSize: 10.5 }}>Today</Text>
            </TouchableOpacity>
          </LiquidGlassCard>
        )}
      </Animated.View>

      {/* Main Interactive Stage */}
      {loading ? (
        <View style={styles.centerBox}>
          <LiquidGlassPill isDark={theme.isDark} style={{ paddingHorizontal: 18, paddingVertical: 11 }}>
            <ActivityIndicator size="small" color="#FBBF24" />
            <Text style={{ color: theme.text, fontWeight: '800', marginLeft: 8, fontSize: 12.5 }}>
              Aligning 3D observation capsules...
            </Text>
          </LiquidGlassPill>
        </View>
      ) : fetchError ? (
        <View style={styles.emptyStage} pointerEvents="box-none">
          <LiquidGlassCard isDark={theme.isDark} radius={26} style={{ width: '100%', maxWidth: 380 }} contentStyle={{ padding: 20, alignItems: 'center' }}>
            <Ionicons name="cloud-offline-outline" size={28} color={theme.danger} />
            <Text style={{ fontSize: 18, fontWeight: '900', color: theme.text, marginTop: 6 }}>Could not reach campus server</Text>
            <Text style={{ fontSize: 12.5, color: theme.textMuted, textAlign: 'center', marginTop: 4 }}>{fetchError}</Text>
            <TouchableOpacity onPress={() => fetchEvents(false)} style={[styles.clearBtn, { backgroundColor: theme.primary }]}>
              <Ionicons name="refresh" size={15} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>Retry</Text>
            </TouchableOpacity>
          </LiquidGlassCard>
        </View>
      ) : events.length === 0 ? (
        /* 3D Camera Automatically Swings over 900ms to Front-Facing Symmetrical London Eye View! */
        <View style={styles.emptyStage} pointerEvents="box-none">
          <LiquidGlassCard
            isDark={theme.isDark}
            radius={26}
            accentBorder={theme.isDark ? 'rgba(251,191,36,0.45)' : 'rgba(2,132,199,0.40)'}
            style={{ width: '100%', maxWidth: 380 }}
            contentStyle={{ padding: 20, alignItems: 'center' }}
          >
            <Ionicons name="aperture-outline" size={28} color={theme.accent} />
            <Text style={{ fontSize: 20, fontWeight: '900', color: theme.text, marginTop: 6 }}>No event found</Text>
            <Text style={{ fontSize: 13, color: theme.textMuted, textAlign: 'center', marginTop: 4, lineHeight: 19 }}>
              {hasActiveFilters
                ? 'No Ferris wheel capsules match your active search or filters.'
                : 'No upcoming campus events are scheduled on the wheel yet.'}
            </Text>
            {hasActiveFilters && (
              <TouchableOpacity onPress={clearAllFilters} style={[styles.clearBtn, { backgroundColor: theme.primary }]}>
                <Ionicons name="refresh" size={16} color="#FFF" />
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>Clear All Filters</Text>
              </TouchableOpacity>
            )}
          </LiquidGlassCard>
        </View>
      ) : listMode ? (
        /* Accessible Screen-Reader Friendly Liquid Glass List View */
        <FlatList
          data={events}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 110, gap: 12, maxWidth: 740, width: '100%', alignSelf: 'center' }}
          renderItem={({ item }) => (
            <TouchableOpacity
              onPress={() => onOpenEvent(item.id)}
              activeOpacity={0.9}
              accessibilityRole="button"
              accessibilityLabel={`${item.title} by ${item.club_name}, ${formatCollegeTime(item.start_at, item.college_timezone)}, ${formatRupees(item.effective_fee_paise)}, ${item.seats.available_seats} seats left`}
            >
              <LiquidGlassCard isDark={theme.isDark} radius={20} contentStyle={{ padding: 15 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 11, fontWeight: '900', color: item.club_accent_color || theme.primary }}>
                    {item.club_name.toUpperCase()}
                  </Text>
                  {item.pod_badge && (
                    <View style={[styles.badge, { backgroundColor: BADGE_COLORS[item.pod_badge] || theme.primary }]}>
                      <Text style={styles.badgeText}>{item.pod_badge}</Text>
                    </View>
                  )}
                </View>
                <Text style={{ fontSize: 17, fontWeight: '900', color: theme.text, marginTop: 4 }} numberOfLines={2}>
                  {item.title}
                </Text>
                <Text style={{ fontSize: 12.5, color: theme.textMuted, marginTop: 2 }}>
                  {formatCollegeTime(item.start_at, item.college_timezone)} · {item.venue}
                </Text>
                <View style={styles.listFooter}>
                  <Text style={{ fontWeight: '800', color: theme.text }}>{formatRupees(item.effective_fee_paise)}</Text>
                  <Text style={{ fontWeight: '700', color: item.seats.available_seats > 0 ? theme.success : theme.danger }}>
                    {item.seats.available_seats > 0 ? `${item.seats.available_seats} seats left` : 'Waitlist'}
                  </Text>
                </View>
              </LiquidGlassCard>
            </TouchableOpacity>
          )}
        />
      ) : (
        /* INTERACTIVE EDGE-ON 3D GESTURE STAGE — SELECTED CAPSULE AT ~78% WIDTH */
        <View
          style={styles.wheelStage}
          {...panResponder.panHandlers}
          {...(Platform.OS === 'web'
            ? {
                onWheel: (e: any) => {
                  const dir = e.nativeEvent?.deltaY > 0 ? 1 : -1;
                  spinToIndex(activeIdx + dir);
                },
              }
            : {})}
        >
          {/* Prominent 78%-width Liquid Glass Event Panel Visually Framed Inside Foreground Capsule */}
          {currentEvent && (
            <Animated.View style={[styles.capsuleHudContainer, { transform: [{ scale: zoomScale }] }]}>
              <TouchableOpacity
                activeOpacity={0.94}
                onPress={() => handlePodZoomOpen(currentEvent.id)}
                accessibilityRole="button"
                accessibilityLabel={`Capsule ${activeIdx + 1} of ${events.length}: ${currentEvent.title} by ${currentEvent.club_name}. Tap to dive into capsule and book.`}
              >
                <LiquidGlassCard
                  isDark={theme.isDark}
                  radius={26}
                  intensity={48}
                  accentBorder={badgeColor || (theme.isDark ? 'rgba(251, 191, 36, 0.62)' : 'rgba(2, 132, 199, 0.50)')}
                  contentStyle={{ padding: 15 }}
                >
                  {/* Club Color Chip, Pod Index, Status Badge & Bookmark */}
                  <View style={styles.podHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      <View style={[styles.clubDot, { backgroundColor: currentEvent.club_accent_color || theme.primary }]} />
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '900',
                          letterSpacing: 0.7,
                          color: currentEvent.club_accent_color || theme.primary,
                        }}
                        numberOfLines={1}
                      >
                        POD {String(activeIdx + 1).padStart(2, '0')} · {currentEvent.club_name.toUpperCase()}
                      </Text>
                    </View>
                    {resolvedBadge && (
                      <View style={[styles.badge, { backgroundColor: badgeColor || theme.primary }]}>
                        <Text style={styles.badgeText}>{resolvedBadge}</Text>
                      </View>
                    )}
                    <TouchableOpacity
                      onPress={() => toggleBookmark(currentEvent)}
                      style={{ paddingLeft: 6, minWidth: 28, minHeight: 28, alignItems: 'center', justifyContent: 'center' }}
                      accessibilityLabel={currentEvent.is_bookmarked ? 'Remove bookmark' : 'Bookmark event'}
                    >
                      <Ionicons
                        name={currentEvent.is_bookmarked ? 'bookmark' : 'bookmark-outline'}
                        size={18}
                        color={currentEvent.is_bookmarked ? '#F59E0B' : theme.textMuted}
                      />
                    </TouchableOpacity>
                  </View>

                  <Text style={[styles.podTitle, { color: theme.text }]} numberOfLines={2}>
                    {currentEvent.title}
                  </Text>

                  <View style={styles.podMetaRow}>
                    <Ionicons name="calendar-outline" size={13.5} color={theme.accent} />
                    <Text style={{ fontSize: 12, fontWeight: '700', color: theme.textMuted }}>
                      {formatCollegeTime(currentEvent.start_at, currentEvent.college_timezone)}
                    </Text>
                  </View>
                  <View style={styles.podMetaRow}>
                    <Ionicons name="location-outline" size={13.5} color={theme.primary} />
                    <Text style={{ fontSize: 11.5, color: theme.textMuted }} numberOfLines={1}>
                      {currentEvent.venue} ·{' '}
                      {currentEvent.participation_type === 'team'
                        ? `Team (${currentEvent.team_min_size}-${currentEvent.team_max_size})`
                        : 'Individual'}
                      {currentEvent.od_enabled ? ' · OD ✓' : ''}
                    </Text>
                  </View>

                  {/* Real Proportional Capsule Occupancy Indicator (never invented!) */}
                  <View style={styles.occupancyRow}>
                    <View style={{ flexDirection: 'row', gap: 3, alignItems: 'center' }}>
                      {Array.from({ length: occupancyDots.total }).map((_, idx) => (
                        <Ionicons
                          key={idx}
                          name="person"
                          size={11}
                          color={idx < occupancyDots.filled ? theme.accent : 'rgba(148,163,184,0.35)'}
                        />
                      ))}
                      <Text style={{ fontSize: 10, fontWeight: '700', color: theme.textMuted, marginLeft: 4 }}>
                        {currentEvent.seats.available_seats > 0
                          ? `${currentEvent.seats.available_seats}/${currentEvent.seats.usable_seats} open`
                          : currentEvent.waitlist_enabled
                          ? `Waitlist (${currentEvent.seats.waitlist_waiting_count})`
                          : 'Sold Out'}
                      </Text>
                    </View>
                  </View>

                  <View style={[styles.podFooter, { borderTopColor: theme.border }]}>
                    <View style={styles.pricePill}>
                      <Text style={{ fontSize: 14, fontWeight: '900', color: theme.text }}>
                        {formatRupees(currentEvent.effective_fee_paise)}
                      </Text>
                    </View>
                    <View style={[styles.boardPodCta, { backgroundColor: theme.primary }]}>
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 11.5 }}>Open Pod</Text>
                      <Ionicons name="arrow-forward" size={14} color="#FFF" />
                    </View>
                  </View>
                </LiquidGlassCard>
              </TouchableOpacity>
            </Animated.View>
          )}

          {/* Right Vertical Wheel Stepper & Pod Counter (fades during spin) */}
          <Animated.View style={[styles.wheelNavControls, { opacity: chromeOpacity }]}>
            <LiquidGlassPill
              isDark={theme.isDark}
              onPress={() => spinToIndex(activeIdx - 1)}
              style={[styles.wheelStepBtn, { opacity: activeIdx <= 0 ? 0.35 : 1 }]}
              accessibilityLabel="Previous event pod"
            >
              <Ionicons name="chevron-up" size={18} color={theme.text} />
            </LiquidGlassPill>
            <LiquidGlassPill isDark={theme.isDark} style={styles.podCounterPill}>
              <Text style={{ color: theme.text, fontWeight: '900', fontSize: 10.5 }}>
                {activeIdx + 1}/{events.length}
              </Text>
            </LiquidGlassPill>
            <LiquidGlassPill
              isDark={theme.isDark}
              onPress={() => spinToIndex(activeIdx + 1)}
              style={[styles.wheelStepBtn, { opacity: activeIdx >= events.length - 1 ? 0.35 : 1 }]}
              accessibilityLabel="Next event pod"
            >
              <Ionicons name="chevron-down" size={18} color={theme.text} />
            </LiquidGlassPill>
          </Animated.View>

          <Animated.View style={[styles.swipeHint, { opacity: chromeOpacity }]} pointerEvents="none">
            <Ionicons name="swap-vertical" size={12.5} color="#FDE68A" />
            <Text style={styles.swipeHintText} numberOfLines={1}>
              Swipe vertically to spin · Tap pod to board
            </Text>
          </Animated.View>
        </View>
      )}

      {/* Liquid Glass Filter Bottom Sheet Modal */}
      <Modal visible={showFilters} transparent animationType="slide" onRequestClose={() => setShowFilters(false)}>
        <View style={styles.modalBackdrop}>
          <LiquidGlassCard isDark={theme.isDark} radius={28} style={styles.filterSheetWrap} contentStyle={{ padding: 22 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <Text style={{ fontSize: 19, fontWeight: '900', color: theme.text }}>Filter Ferris Wheel Pods</Text>
              <TouchableOpacity onPress={() => setShowFilters(false)} style={{ padding: 6 }}>
                <Ionicons name="close" size={24} color={theme.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.filterHeading, { color: theme.textMuted }]}>CATEGORY</Text>
            <View style={styles.chipWrap}>
              {TAGS.map((t) => (
                <TouchableOpacity
                  key={t}
                  onPress={() => setTag(t)}
                  style={[styles.filterChip, { backgroundColor: tag === t ? theme.primary : theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ color: tag === t ? '#FFF' : theme.text, fontWeight: '700', fontSize: 13 }}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.filterHeading, { color: theme.textMuted }]}>PARTICIPATION</Text>
            <View style={styles.chipWrap}>
              {[
                { k: null, l: 'Any' },
                { k: 'individual', l: 'Individual' },
                { k: 'team', l: 'Team' },
              ].map((o) => (
                <TouchableOpacity
                  key={String(o.k)}
                  onPress={() => setPartType(o.k)}
                  style={[styles.filterChip, { backgroundColor: partType === o.k ? theme.primary : theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ color: partType === o.k ? '#FFF' : theme.text, fontWeight: '700', fontSize: 13 }}>{o.l}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.filterHeading, { color: theme.textMuted }]}>PRICE & AVAILABILITY</Text>
            <View style={styles.chipWrap}>
              {[
                { k: null, l: 'All Prices' },
                { k: 'free', l: 'Free' },
                { k: 'paid', l: 'Paid' },
              ].map((o) => (
                <TouchableOpacity
                  key={String(o.k)}
                  onPress={() => setPriceFilter(o.k)}
                  style={[styles.filterChip, { backgroundColor: priceFilter === o.k ? theme.primary : theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ color: priceFilter === o.k ? '#FFF' : theme.text, fontWeight: '700', fontSize: 13 }}>{o.l}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                onPress={() => setBookmarkedOnly((v) => !v)}
                style={[styles.filterChip, { backgroundColor: bookmarkedOnly ? '#F59E0B' : theme.card, borderColor: theme.border }]}
              >
                <Text style={{ color: bookmarkedOnly ? '#FFF' : theme.text, fontWeight: '700', fontSize: 13 }}>Bookmarked Only</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.chipWrap}>
              {[
                { k: null, l: 'Any Availability' },
                { k: 'open', l: 'Seats Open' },
                { k: 'filling_fast', l: 'Filling Fast' },
                { k: 'waitlist', l: 'Waitlist' },
              ].map((o) => (
                <TouchableOpacity
                  key={String(o.k)}
                  onPress={() => setAvailFilter(o.k)}
                  style={[styles.filterChip, { backgroundColor: availFilter === o.k ? theme.accent : theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ color: availFilter === o.k ? '#FFF' : theme.text, fontWeight: '700', fontSize: 13 }}>{o.l}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
              <TouchableOpacity
                style={[styles.modalBtn, { flex: 1, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }]}
                onPress={() => {
                  clearAllFilters();
                  setShowFilters(false);
                }}
              >
                <Text style={{ color: theme.text, fontWeight: '700' }}>Clear</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { flex: 2, backgroundColor: theme.primary }]}
                onPress={() => {
                  setShowFilters(false);
                  fetchEvents(true);
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Apply & Spin Wheel</Text>
              </TouchableOpacity>
            </View>
          </LiquidGlassCard>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    paddingTop: Platform.OS === 'ios' ? 54 : 36,
    paddingHorizontal: 12,
    zIndex: 30,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  topTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6 },
  titleGlassPill: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'flex-start',
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
  },
  kicker: { fontSize: 8.5, fontWeight: '900', letterSpacing: 0.8 },
  screenTitle: { fontSize: 15.5, fontWeight: '900', marginTop: 1 },
  iconPill: { width: 34, height: 34, paddingHorizontal: 0, paddingVertical: 0, borderRadius: 17 },
  searchInner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  stripRow: { gap: 7, paddingVertical: 4 },
  sunArcRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 8, gap: 6 },
  sunArcBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 7,
    borderRadius: 12,
  },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyStage: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 108,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    marginTop: 14,
  },
  wheelStage: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    position: 'relative',
    paddingLeft: 14,
    paddingRight: 52,
    paddingBottom: Platform.OS === 'ios' ? 124 : 114,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  // Cleanly anchored below the unobstructed foreground 3D glass capsule with safe clearance from right stepper
  capsuleHudContainer: {
    width: '100%',
    maxWidth: 332,
    alignSelf: 'center',
  },
  podHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 },
  clubDot: { width: 8, height: 8, borderRadius: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
  podTitle: { fontSize: 16.5, fontWeight: '900', marginBottom: 5, lineHeight: 21 },
  podMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 3 },
  occupancyRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center' },
  podFooter: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pricePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, backgroundColor: 'rgba(148,163,184,0.18)' },
  boardPodCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  wheelNavControls: { position: 'absolute', right: 8, bottom: Platform.OS === 'ios' ? 156 : 146, gap: 7, alignItems: 'center', zIndex: 30 },
  wheelStepBtn: { width: 36, height: 36, paddingHorizontal: 0, paddingVertical: 0, borderRadius: 18 },
  podCounterPill: { paddingHorizontal: 8, paddingVertical: 4, minHeight: 26 },
  swipeHint: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 92 : 84,
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(11, 19, 43, 0.78)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    zIndex: 35,
  },
  swipeHintText: { color: '#FEF3C7', fontSize: 10.5, fontWeight: '700' },
  listFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.72)', justifyContent: 'flex-end' },
  filterSheetWrap: { width: '100%', maxWidth: 540, alignSelf: 'center', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  filterHeading: { fontSize: 11, fontWeight: '900', letterSpacing: 1, marginTop: 10, marginBottom: 8 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  filterChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  modalBtn: { paddingVertical: 13, borderRadius: 14, alignItems: 'center' },
});
