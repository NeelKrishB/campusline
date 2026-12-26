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

const BADGE_COLORS: Record<string, string> = {
  Registered: '#10B981',
  'Filling fast': '#F59E0B',
  Waitlist: '#EC4899',
  Bookmarked: '#38BDF8',
  'Payment in progress': '#8B5CF6',
};

/**
 * Full 3D London Eye Events Discovery World (Phase 3):
 * - Renders the full cantilevered 3D London Eye, 24 Blender glass passenger capsules, Thames river,
 *   Westminster Bridge, Big Ben, city skyline, moving riverboats & clouds across iOS, Android & Web.
 * - Zero-re-render 60 FPS gesture loop: finger drag & spring momentum update `sceneStateRef`
 *   directly in the Three.js rAF loop; React only updates when the snapped pod index changes.
 * - Selected capsule moves prominently forward with a connected frosted-glass event HUD card.
 * - Empty state smoothly swings the 3D camera to the symmetrical front-facing view of the wheel.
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
  const [listMode, setListMode] = useState(false);

  // Filters (identical API contracts & query parameters)
  const [search, setSearch] = useState('');
  const [dateBucket, setDateBucket] = useState<string | null>(null); // today | this_week | later | null
  const [tag, setTag] = useState<string>('All');
  const [partType, setPartType] = useState<string | null>(null);
  const [priceFilter, setPriceFilter] = useState<string | null>(null);
  const [availFilter, setAvailFilter] = useState<string | null>(null);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Snapped active pod index (only updates React state on integer pod change -> zero 60fps re-renders!)
  const [activeIdx, setActiveIdx] = useState(0);
  const animVal = useRef(new Animated.Value(0)).current;
  const zoomScale = useRef(new Animated.Value(1)).current;
  const lastSnappedRef = useRef(0);

  // Shared mutable state read directly inside LondonEyeScene's requestAnimationFrame loop
  const sceneStateRef = useRef<LondonEyeSharedState>({
    wheelPos: 0,
    eventCount: 0,
    emptyMode: false,
    zoomProgress: 0,
    activeAccentHex: '#38BDF8',
  });

  useEffect(() => {
    const sub = animVal.addListener(({ value }) => {
      sceneStateRef.current.wheelPos = value;
      const nearest = Math.max(0, Math.min(Math.max(sceneStateRef.current.eventCount - 1, 0), Math.round(value)));
      if (nearest !== lastSnappedRef.current) {
        lastSnappedRef.current = nearest;
        setActiveIdx(nearest);
        if (Platform.OS !== 'web') {
          Haptics.selectionAsync().catch(() => {});
        }
      }
    });
    return () => animVal.removeListener(sub);
  }, [animVal]);

  const spinToIndex = useCallback(
    (targetIdx: number, brisk: boolean = false) => {
      if (events.length === 0) return;
      const clamped = Math.max(0, Math.min(events.length - 1, targetIdx));
      if (brisk) {
        Animated.sequence([
          Animated.timing(animVal, {
            toValue: clamped + 1.6,
            duration: 240,
            useNativeDriver: false,
          }),
          Animated.spring(animVal, {
            toValue: clamped,
            friction: 7,
            tension: 58,
            useNativeDriver: false,
          }),
        ]).start();
      } else {
        Animated.spring(animVal, {
          toValue: clamped,
          friction: 7.4,
          tension: 64,
          useNativeDriver: false,
        }).start();
      }
    },
    [animVal, events.length]
  );

  const fetchEvents = useCallback(
    async (withBriskSpin = false) => {
      setLoading(true);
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
        if (rows.length > 0) {
          animVal.setValue(0);
          sceneStateRef.current.wheelPos = 0;
          lastSnappedRef.current = 0;
          setActiveIdx(0);
          if (withBriskSpin) {
            Animated.sequence([
              Animated.timing(animVal, { toValue: Math.min(rows.length - 1, 1.8), duration: 220, useNativeDriver: false }),
              Animated.spring(animVal, { toValue: 0, friction: 7, tension: 60, useNativeDriver: false }),
            ]).start();
          }
        }
      } catch {
        setEvents([]);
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

  // Sync active capsule accent color & empty camera mode cleanly into 3D scene
  const currentEvent = events[activeIdx] || null;
  useEffect(() => {
    sceneStateRef.current.eventCount = events.length;
    sceneStateRef.current.emptyMode = !loading && events.length === 0;
    const badgeHex = currentEvent?.pod_badge ? BADGE_COLORS[currentEvent.pod_badge] : null;
    sceneStateRef.current.activeAccentHex =
      badgeHex || currentEvent?.club_accent_color || (theme.isDark ? '#FBBF24' : '#38BDF8');
  }, [events.length, loading, currentEvent, theme.isDark]);

  // Finger-following PanResponder with velocity momentum & spring snap directly driving 3D wheel!
  const dragStartPos = useRef(0);
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderGrant: () => {
          animVal.stopAnimation((val) => {
            dragStartPos.current = val;
          });
        },
        onPanResponderMove: (_, g) => {
          if (events.length <= 1) return;
          const deltaPods = -g.dy / 145;
          const next = Math.max(-0.35, Math.min(events.length - 0.65, dragStartPos.current + deltaPods));
          animVal.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          if (events.length === 0) return;
          const projected = sceneStateRef.current.wheelPos - g.vy * 0.48;
          const snapIdx = Math.max(0, Math.min(events.length - 1, Math.round(projected)));
          Animated.spring(animVal, {
            toValue: snapIdx,
            velocity: -g.vy * 1.4,
            friction: 7.2,
            tension: 62,
            useNativeDriver: false,
          }).start();
        },
      }),
    [animVal, events.length]
  );

  const toggleBookmark = async (ev: any) => {
    try {
      await apiRequest(`/api/events/${ev.id}/bookmark`, { method: ev.is_bookmarked ? 'DELETE' : 'POST' });
      setEvents((prev) =>
        prev.map((item) => (item.id === ev.id ? { ...item, is_bookmarked: !item.is_bookmarked } : item))
      );
    } catch {}
  };

  const handlePodZoomOpen = (eventId: string) => {
    sceneStateRef.current.zoomProgress = 1;
    Animated.sequence([
      Animated.timing(zoomScale, { toValue: 1.05, duration: 150, useNativeDriver: true }),
      Animated.timing(zoomScale, { toValue: 1, duration: 110, useNativeDriver: true }),
    ]).start(() => {
      sceneStateRef.current.zoomProgress = 0;
      onOpenEvent(eventId);
    });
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

  const badgeColor = currentEvent?.pod_badge ? BADGE_COLORS[currentEvent.pod_badge] || theme.primary : null;

  return (
    <View style={styles.root}>
      {/* FULL 3D LONDON EYE, THAMES RIVER, WESTMINSTER, BIG BEN & SKYLINE WORLD */}
      <LondonEye3DView isDark={theme.isDark} paused={listMode} sharedRef={sceneStateRef} />

      {/* Subtle top atmospheric vignette for crisp HUD legibility over bright daylight sky */}
      <View
        pointerEvents="none"
        style={[
          styles.topVignette,
          { backgroundColor: theme.isDark ? 'rgba(4,8,23,0.44)' : 'rgba(11,25,48,0.22)' },
        ]}
      />

      {/* Top Navigation & Search / Filter / Accessible List Controls */}
      <View style={styles.topBar}>
        <View style={styles.topTitleRow}>
          <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
            <Text style={styles.kicker} numberOfLines={1}>
              {user?.college_name || 'CAMPUSLINE'} · {theme.isDark ? 'NIGHT 3D' : 'DAY 3D'}
            </Text>
            <Text style={styles.screenTitle} numberOfLines={1}>
              {clubFilter ? clubFilter.name : 'Events Wheel'}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            <TouchableOpacity
              onPress={onOpenFests}
              style={[styles.pillAction, { backgroundColor: 'rgba(124, 58, 237, 0.90)' }]}
              accessibilityLabel="Browse college fests and passes"
            >
              <Ionicons name="sparkles" size={14} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Fests</Text>
            </TouchableOpacity>
            {onOpenCreateEvent && (
              <TouchableOpacity
                onPress={onOpenCreateEvent}
                style={[styles.iconCircle, { backgroundColor: '#059669' }]}
                accessibilityLabel="Create new event"
              >
                <Ionicons name="add" size={20} color="#FFF" />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={onOpenNotifications}
              style={[styles.iconCircle, { backgroundColor: theme.cardGlass, borderWidth: 1, borderColor: theme.border }]}
              accessibilityLabel="Notifications inbox"
            >
              <Ionicons name="notifications-outline" size={19} color={theme.text} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={toggleTheme}
              style={[styles.iconCircle, { backgroundColor: theme.cardGlass, borderWidth: 1, borderColor: theme.border }]}
              accessibilityLabel="Toggle day or night mode"
            >
              <Ionicons name={theme.isDark ? 'sunny' : 'moon'} size={18} color={theme.accent} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Search + Quick List View + Filter Icon */}
        <View style={styles.searchRow}>
          <View style={[styles.searchBox, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}>
            <Ionicons name="search" size={17} color={theme.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search events, venues, clubs..."
              placeholderTextColor={theme.textMuted}
              style={{ flex: 1, color: theme.text, fontSize: 13.5, paddingVertical: 8 }}
              accessibilityLabel="Search campus events"
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={17} color={theme.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            onPress={() => setListMode((v) => !v)}
            style={[
              styles.toolBtn,
              { backgroundColor: listMode ? theme.primary : theme.cardGlass, borderColor: theme.border },
            ]}
            accessibilityLabel={listMode ? 'Switch to 3D Ferris wheel view' : 'Switch to accessible list view'}
          >
            <Ionicons name={listMode ? 'aperture-outline' : 'list'} size={19} color={listMode ? '#FFF' : theme.text} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setShowFilters(true)}
            style={[
              styles.toolBtn,
              {
                backgroundColor: hasActiveFilters ? theme.accent : theme.cardGlass,
                borderColor: theme.border,
              },
            ]}
            accessibilityLabel="Open event filters"
          >
            <Ionicons name="options" size={19} color={hasActiveFilters ? '#FFF' : theme.text} />
          </TouchableOpacity>
        </View>

        {/* Today / This week / Later Strip + Active Club Filter Chip */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stripRow}>
          {[
            { key: null, label: 'All Pods' },
            { key: 'today', label: 'Today' },
            { key: 'this_week', label: 'This week' },
            { key: 'later', label: 'Later' },
          ].map((b) => (
            <TouchableOpacity
              key={String(b.key)}
              onPress={() => setDateBucket(b.key)}
              style={[
                styles.stripChip,
                {
                  backgroundColor: dateBucket === b.key ? theme.primary : theme.cardGlass,
                  borderColor: dateBucket === b.key ? theme.primary : theme.border,
                },
              ]}
            >
              <Text style={{ color: dateBucket === b.key ? '#FFF' : theme.text, fontWeight: '800', fontSize: 12 }}>
                {b.label}
              </Text>
            </TouchableOpacity>
          ))}
          {clubFilter && (
            <TouchableOpacity
              onPress={onClearClubFilter}
              style={[styles.stripChip, { backgroundColor: '#F59E0B', borderColor: '#F59E0B', flexDirection: 'row', gap: 5, alignItems: 'center' }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Club: {clubFilter.name}</Text>
              <Ionicons name="close" size={14} color="#FFF" />
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {/* Main Interactive Stage */}
      {loading ? (
        <View style={styles.centerBox}>
          <View style={styles.loadingPill}>
            <ActivityIndicator size="small" color="#FBBF24" />
            <Text style={{ color: '#FFF', fontWeight: '800', marginLeft: 10 }}>Loading 3D observation capsules...</Text>
          </View>
        </View>
      ) : events.length === 0 ? (
        /* 3D Camera Automatically Swings to Front-Facing Symmetrical London Eye View! */
        <View style={styles.emptyStage} pointerEvents="box-none">
          <View
            style={[
              styles.emptyGlassCard,
              {
                backgroundColor: theme.isDark ? 'rgba(9, 16, 36, 0.84)' : 'rgba(255, 253, 248, 0.88)',
                borderColor: theme.isDark ? 'rgba(251,191,36,0.45)' : 'rgba(2,132,199,0.35)',
              },
            ]}
          >
            <Ionicons name="aperture-outline" size={26} color={theme.accent} />
            <Text style={{ fontSize: 20, fontWeight: '900', color: theme.text, marginTop: 6 }}>No event found</Text>
            <Text style={{ fontSize: 13, color: theme.textMuted, textAlign: 'center', marginTop: 4, lineHeight: 19 }}>
              {hasActiveFilters
                ? 'No Ferris wheel capsules match your active search or filters.'
                : 'No upcoming campus events are scheduled on the wheel yet.'}
            </Text>
            {hasActiveFilters && (
              <TouchableOpacity
                onPress={clearAllFilters}
                style={[styles.clearBtn, { backgroundColor: theme.primary }]}
              >
                <Ionicons name="refresh" size={16} color="#FFF" />
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>Clear All Filters</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : listMode ? (
        /* Accessible Screen-Reader Friendly Quick List View */
        <FlatList
          data={events}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 110, gap: 12 }}
          renderItem={({ item }) => (
            <TouchableOpacity
              onPress={() => onOpenEvent(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`${item.title} by ${item.club_name}, ${formatCollegeTime(item.start_at, item.college_timezone)}, ${formatRupees(item.effective_fee_paise)}, ${item.seats.available_seats} seats left`}
              style={[styles.listCard, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}
            >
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
              <Text style={{ fontSize: 17, fontWeight: '900', color: theme.text, marginTop: 4 }}>{item.title}</Text>
              <Text style={{ fontSize: 12.5, color: theme.textMuted, marginTop: 2 }}>
                {formatCollegeTime(item.start_at, item.college_timezone)} · {item.venue}
              </Text>
              <View style={styles.listFooter}>
                <Text style={{ fontWeight: '800', color: theme.text }}>{formatRupees(item.effective_fee_paise)}</Text>
                <Text style={{ fontWeight: '700', color: item.seats.available_seats > 0 ? theme.success : theme.danger }}>
                  {item.seats.available_seats > 0 ? `${item.seats.available_seats} seats left` : 'Waitlist'}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        />
      ) : (
        /* INTERACTIVE 3D GESTURE STAGE — UNOBSTRUCTED 3D LONDON EYE + CONNECTED FROSTED POD HUD */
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
          {/* Connected Frosted-Glass Capsule Callout anchored beside the prominent 3D Glass Capsule */}
          {currentEvent && (
            <Animated.View style={[styles.hudAnchorRow, { transform: [{ scale: zoomScale }] }]}>
              {/* Glowing Spatial Tether connecting the 3D Capsule Rim to the Frosted HUD Card */}
              <View style={styles.tetherWrap} pointerEvents="none">
                <View
                  style={[
                    styles.tetherNode,
                    {
                      backgroundColor: badgeColor || (theme.isDark ? '#FBBF24' : '#38BDF8'),
                      borderColor: '#FFFFFF',
                    },
                  ]}
                />
                <View
                  style={[
                    styles.tetherLine,
                    { backgroundColor: badgeColor || (theme.isDark ? '#FBBF24' : '#38BDF8') },
                  ]}
                />
              </View>

              <TouchableOpacity
                activeOpacity={0.94}
                onPress={() => handlePodZoomOpen(currentEvent.id)}
                accessibilityRole="button"
                accessibilityLabel={`Capsule ${activeIdx + 1} of ${events.length}: ${currentEvent.title} by ${currentEvent.club_name}. Tap to view details and book.`}
                style={[
                  styles.glassPodCard,
                  {
                    backgroundColor: theme.isDark ? 'rgba(10, 18, 42, 0.80)' : 'rgba(255, 253, 248, 0.86)',
                    borderColor: badgeColor || (theme.isDark ? 'rgba(251, 191, 36, 0.65)' : 'rgba(2, 132, 199, 0.55)'),
                  },
                ]}
              >
                <View
                  style={[
                    styles.podGlassSheen,
                    { backgroundColor: theme.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.58)' },
                  ]}
                />

                {/* Pod Number & Club Header */}
                <View style={styles.podHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    <View
                      style={[
                        styles.clubDot,
                        { backgroundColor: currentEvent.club_accent_color || theme.primary },
                      ]}
                    />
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
                  {currentEvent.pod_badge && (
                    <View style={[styles.badge, { backgroundColor: badgeColor || theme.primary }]}>
                      <Text style={styles.badgeText}>{currentEvent.pod_badge}</Text>
                    </View>
                  )}
                  <TouchableOpacity onPress={() => toggleBookmark(currentEvent)} style={{ paddingLeft: 6 }}>
                    <Ionicons
                      name={currentEvent.is_bookmarked ? 'bookmark' : 'bookmark-outline'}
                      size={18}
                      color={currentEvent.is_bookmarked ? '#38BDF8' : theme.textMuted}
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

                <View style={[styles.podFooter, { borderTopColor: theme.border }]}>
                  <View style={styles.pricePill}>
                    <Text style={{ fontSize: 14.5, fontWeight: '900', color: theme.text }}>
                      {formatRupees(currentEvent.effective_fee_paise)}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: currentEvent.seats.available_seats > 0 ? theme.success : theme.danger,
                      }}
                    >
                      {currentEvent.seats.available_seats > 0
                        ? `${currentEvent.seats.available_seats}/${currentEvent.seats.usable_seats} seats`
                        : currentEvent.waitlist_enabled
                        ? `Waitlist (${currentEvent.seats.waitlist_waiting_count})`
                        : 'Sold Out'}
                    </Text>
                    <Ionicons name="arrow-forward-circle" size={21} color={theme.primary} />
                  </View>
                </View>
              </TouchableOpacity>
            </Animated.View>
          )}

          {/* Right Vertical Wheel Stepper & Pod Counter */}
          <View style={styles.wheelNavControls}>
            <TouchableOpacity
              onPress={() => spinToIndex(activeIdx - 1)}
              disabled={activeIdx <= 0}
              style={[styles.wheelStepBtn, { backgroundColor: theme.cardGlass, borderColor: theme.border, opacity: activeIdx <= 0 ? 0.35 : 1 }]}
              accessibilityLabel="Previous event pod"
            >
              <Ionicons name="chevron-up" size={20} color={theme.text} />
            </TouchableOpacity>
            <View style={[styles.podCounterPill, { backgroundColor: theme.cardGlass, borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontWeight: '900', fontSize: 11 }}>
                {activeIdx + 1}/{events.length}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => spinToIndex(activeIdx + 1)}
              disabled={activeIdx >= events.length - 1}
              style={[styles.wheelStepBtn, { backgroundColor: theme.cardGlass, borderColor: theme.border, opacity: activeIdx >= events.length - 1 ? 0.35 : 1 }]}
              accessibilityLabel="Next event pod"
            >
              <Ionicons name="chevron-down" size={20} color={theme.text} />
            </TouchableOpacity>
          </View>

          <View style={styles.swipeHint}>
            <Ionicons name="swap-vertical" size={13} color="#FDE68A" />
            <Text style={styles.swipeHintText} numberOfLines={1}>
              Swipe up/down to spin 3D wheel · Tap card to open
            </Text>
          </View>
        </View>
      )}

      {/* Filter Drawer Modal (100% preserved) */}
      <Modal visible={showFilters} transparent animationType="slide" onRequestClose={() => setShowFilters(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.filterSheet, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <Text style={{ fontSize: 19, fontWeight: '900', color: theme.text }}>Filter Ferris Wheel Pods</Text>
              <TouchableOpacity onPress={() => setShowFilters(false)}>
                <Ionicons name="close" size={24} color={theme.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.filterHeading, { color: theme.textMuted }]}>TAG</Text>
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
                style={[styles.filterChip, { backgroundColor: bookmarkedOnly ? '#38BDF8' : theme.card, borderColor: theme.border }]}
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
                <Text style={{ color: theme.text, fontWeight: '700' }}>Reset</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { flex: 2, backgroundColor: theme.primary }]}
                onPress={() => {
                  setShowFilters(false);
                  fetchEvents(true);
                }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Spin Wheel to Matches</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  topVignette: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 195,
    zIndex: 5,
  },
  topBar: {
    paddingTop: Platform.OS === 'ios' ? 56 : 42,
    paddingHorizontal: 14,
    zIndex: 30,
    maxWidth: 740,
    width: '100%',
    alignSelf: 'center',
  },
  topTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  kicker: {
    fontSize: 9.5,
    fontWeight: '900',
    letterSpacing: 1.1,
    color: '#FDE68A',
    backgroundColor: 'rgba(15, 23, 42, 0.66)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    alignSelf: 'flex-start',
    overflow: 'hidden',
  },
  screenTitle: {
    fontSize: 21,
    fontWeight: '900',
    color: '#FFFFFF',
    textShadowColor: 'rgba(15, 23, 42, 0.72)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
    marginTop: 2,
  },
  pillAction: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6.5, borderRadius: 999 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1 },
  toolBtn: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stripRow: { gap: 8, paddingVertical: 10 },
  stripChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(11, 19, 43, 0.84)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
  },
  emptyStage: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 104,
  },
  emptyGlassCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 26,
    borderWidth: 1.5,
    padding: 20,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 18,
    elevation: 10,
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
    paddingHorizontal: 16,
    paddingBottom: 92,
    maxWidth: 740,
    width: '100%',
    alignSelf: 'center',
  },
  hudAnchorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    marginRight: 50,
    marginBottom: 42,
    maxWidth: 320,
    width: '78%',
  },
  tetherWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: -2,
  },
  tetherNode: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  tetherLine: {
    width: 24,
    height: 2.5,
    opacity: 0.85,
  },
  glassPodCard: {
    flex: 1,
    borderRadius: 24,
    borderWidth: 1.8,
    padding: 15,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.30,
    shadowRadius: 20,
    elevation: 12,
  },
  podGlassSheen: {
    position: 'absolute',
    top: -16,
    left: 20,
    right: 20,
    height: 32,
    borderRadius: 999,
  },
  podHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  clubDot: { width: 8, height: 8, borderRadius: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
  podTitle: { fontSize: 17.5, fontWeight: '900', marginBottom: 6 },
  podMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 3 },
  podFooter: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pricePill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10, backgroundColor: 'rgba(148,163,184,0.18)' },
  wheelNavControls: { position: 'absolute', right: 12, bottom: 136, gap: 8, alignItems: 'center', zIndex: 30 },
  wheelStepBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  podCounterPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  swipeHint: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 92 : 84,
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(11, 19, 43, 0.80)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    zIndex: 35,
  },
  swipeHintText: { color: '#FEF3C7', fontSize: 10.5, fontWeight: '700' },
  listCard: { borderRadius: 18, padding: 15, borderWidth: 1 },
  listFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.72)', justifyContent: 'flex-end' },
  filterSheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, borderTopWidth: 1, maxWidth: 540, width: '100%', alignSelf: 'center' },
  filterHeading: { fontSize: 11, fontWeight: '900', letterSpacing: 1, marginTop: 10, marginBottom: 8 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  filterChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  modalBtn: { paddingVertical: 13, borderRadius: 14, alignItems: 'center' },
});
