import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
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
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest, formatCollegeTime, formatRupees } from '../api/client';
import { CityRiverBackdrop } from '../components/art/CityRiverBackdrop';
import { FrontFerrisWheelArt } from '../components/art/FrontFerrisWheelArt';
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
 * Section 12.1: Signature London-Eye Ferris Wheel Events Discovery Screen.
 * - Edge-on side view with one large glass pod facing the user.
 * - Finger-following PanResponder swipe up/down with spring momentum & haptic snap.
 * - Today / This week / Later strip spins wheel to matching events.
 * - Filter drawer triggers brisk spin to matching pods; 0 results swings to front-view wheel.
 * - Accessible Quick List View toggle right next to Search & Filter.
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

  // Filters
  const [search, setSearch] = useState('');
  const [dateBucket, setDateBucket] = useState<string | null>(null); // today | this_week | later | null
  const [tag, setTag] = useState<string>('All');
  const [partType, setPartType] = useState<string | null>(null);
  const [priceFilter, setPriceFilter] = useState<string | null>(null);
  const [availFilter, setAvailFilter] = useState<string | null>(null);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Interactive Wheel State (float index: e.g. 1.35 while dragging, snaps to integer pod index)
  const [wheelPos, setWheelPos] = useState(0);
  const wheelPosRef = useRef(0);
  const animVal = useRef(new Animated.Value(0)).current;
  const zoomScale = useRef(new Animated.Value(1)).current;
  const lastHapticIdx = useRef(0);

  useEffect(() => {
    const sub = animVal.addListener(({ value }) => {
      wheelPosRef.current = value;
      setWheelPos(value);
      const nearest = Math.round(value);
      if (nearest !== lastHapticIdx.current) {
        lastHapticIdx.current = nearest;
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
        // Quick playful Ferris wheel spin when applying a filter!
        Animated.sequence([
          Animated.timing(animVal, {
            toValue: clamped + 1.4,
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
          friction: 7.5,
          tension: 65,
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
        if (rows.length > 0) {
          animVal.setValue(0);
          wheelPosRef.current = 0;
          setWheelPos(0);
          if (withBriskSpin) {
            Animated.sequence([
              Animated.timing(animVal, { toValue: Math.min(rows.length - 1, 1.5), duration: 220, useNativeDriver: false }),
              Animated.spring(animVal, { toValue: 0, friction: 7, tension: 60, useNativeDriver: false }),
            ]).start();
          }
        }
      } catch {
        setEvents([]);
      } finally {
        setLoading(false);
      }
    },
    [search, tag, clubFilter, partType, priceFilter, dateBucket, availFilter, bookmarkedOnly, animVal]
  );

  useEffect(() => {
    fetchEvents(false);
  }, [fetchEvents, refreshTick]);

  // Finger-following PanResponder with velocity momentum & spring snap!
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
          // Swipe UP advances to next pod, swipe DOWN goes to previous pod
          const deltaPods = -g.dy / 165;
          const next = Math.max(-0.35, Math.min(events.length - 0.65, dragStartPos.current + deltaPods));
          animVal.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          if (events.length === 0) return;
          const projected = wheelPosRef.current - g.vy * 0.45;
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
    Animated.sequence([
      Animated.timing(zoomScale, { toValue: 1.08, duration: 130, useNativeDriver: true }),
      Animated.timing(zoomScale, { toValue: 1, duration: 100, useNativeDriver: true }),
    ]).start(() => onOpenEvent(eventId));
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

  const activeIdx = Math.max(0, Math.min(events.length - 1, Math.round(wheelPos)));
  const screenH = Dimensions.get('window').height;

  return (
    <View style={styles.root}>
      {/* Painterly Day/Night London Eye City + River Backdrop with 2.5D parallax */}
      <CityRiverBackdrop isDark={theme.isDark} parallaxOffset={wheelPos * 5.5} />

      {/* Top Navigation & Search / Filter / Accessible List Controls */}
      <View style={styles.topBar}>
        <View style={styles.topTitleRow}>
          <View>
            <Text style={styles.kicker}>
              {user?.college_name || 'CAMPUSLINE'} · {theme.isDark ? 'NIGHT SKY' : 'DAYLIGHT'}
            </Text>
            <Text style={styles.screenTitle}>
              {clubFilter ? clubFilter.name : 'Events Wheel'}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TouchableOpacity
              onPress={onOpenFests}
              style={[styles.pillAction, { backgroundColor: 'rgba(124, 58, 237, 0.88)' }]}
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
              style={[styles.iconCircle, { backgroundColor: theme.cardGlass }]}
              accessibilityLabel="Notifications inbox"
            >
              <Ionicons name="notifications-outline" size={19} color={theme.text} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={toggleTheme}
              style={[styles.iconCircle, { backgroundColor: theme.cardGlass }]}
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
            accessibilityLabel={listMode ? 'Switch to Ferris wheel view' : 'Switch to accessible list view'}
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

      {/* Main Content: Loading | Empty Front-View Ferris Wheel | Accessible List | Edge-On Interactive Ferris Wheel */}
      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#FBBF24" />
          <Text style={{ color: '#FFF', fontWeight: '700', marginTop: 10 }}>Loading Ferris wheel pods...</Text>
        </View>
      ) : events.length === 0 ? (
        <FrontFerrisWheelArt
          isDark={theme.isDark}
          onClearFilters={clearAllFilters}
          hasActiveFilters={hasActiveFilters}
        />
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
        /* EDGE-ON LONDON EYE FERRIS WHEEL WITH INTERACTIVE SWIPEABLE GLASS PODS */
        <View
          style={styles.wheelStage}
          {...panResponder.panHandlers}
          // Web mouse-wheel scrolling smoothly spins the Ferris wheel!
          {...(Platform.OS === 'web'
            ? {
                onWheel: (e: any) => {
                  const dir = e.nativeEvent?.deltaY > 0 ? 1 : -1;
                  spinToIndex(activeIdx + dir);
                },
              }
            : {})}
        >
          {/* Edge-On Ferris Wheel Tension Rim & Spokes on the Left Side */}
          <View style={styles.rimOverlay} pointerEvents="none">
            <Svg width={150} height={Math.min(480, screenH * 0.56)} viewBox="0 0 150 480">
              {/* Glowing Double Rim Arc (Edge-on perspective) */}
              <Path
                d="M-30 16 Q115 240 -30 464"
                fill="none"
                stroke={theme.isDark ? '#FBBF24' : '#FFFFFF'}
                strokeWidth="5"
                opacity={theme.isDark ? 0.85 : 0.9}
              />
              <Path
                d="M-44 26 Q92 240 -44 454"
                fill="none"
                stroke={theme.isDark ? '#38BDF8' : '#BAE6FD'}
                strokeWidth="2.5"
                strokeDasharray="8 6"
                opacity="0.75"
              />
              {/* Tension Cables rotating dynamically with wheelPos */}
              {Array.from({ length: 9 }, (_, i) => {
                const offset = ((i - (wheelPos % 1)) / 8) * 440 + 20;
                const curveX = Math.sin((offset / 480) * Math.PI) * 96 - 24;
                return (
                  <Line
                    key={i}
                    x1="-90"
                    y1="240"
                    x2={curveX}
                    y2={offset}
                    stroke={theme.isDark ? 'rgba(251,191,36,0.34)' : 'rgba(255,255,255,0.52)'}
                    strokeWidth="1.4"
                  />
                );
              })}
              {/* Luminous Rim Bulbs */}
              {Array.from({ length: 7 }, (_, i) => {
                const t = ((i + 0.5 - (wheelPos % 1) * 0.6) / 7);
                const y = t * 430 + 25;
                const x = Math.sin(t * Math.PI) * 94 - 22;
                return <Circle key={i} cx={x} cy={y} r={theme.isDark ? 4 : 3} fill="#FDE68A" opacity="0.92" />;
              })}
            </Svg>
          </View>

          {/* Glass Observation Pods Curving Along the Edge-On Arc */}
          <Animated.View style={[styles.podsColumn, { transform: [{ scale: zoomScale }] }]}>
            {events.map((ev, idx) => {
              const rel = idx - wheelPos; // 0 = centerpiece large pod facing user!
              if (Math.abs(rel) > 1.55) return null;

              const absRel = Math.abs(rel);
              const translateY = rel * 136;
              // Edge-on curvature: centerpiece pod swings closest to user (right/center), upper & lower pods curve back toward rim
              const translateX = -absRel * absRel * 28 + (absRel < 0.2 ? 12 : 0);
              const scale = Math.max(0.72, 1 - absRel * 0.17);
              const opacity = Math.max(0.18, 1 - absRel * 0.52);
              const zIndex = Math.round(20 - absRel * 5);
              const isCenter = absRel < 0.45;
              const badgeColor = ev.pod_badge ? BADGE_COLORS[ev.pod_badge] || theme.primary : null;

              return (
                <TouchableOpacity
                  key={ev.id}
                  activeOpacity={0.92}
                  onPress={() => (isCenter ? handlePodZoomOpen(ev.id) : spinToIndex(idx))}
                  style={[
                    styles.glassPod,
                    {
                      zIndex,
                      opacity,
                      transform: [{ translateY }, { translateX }, { scale }],
                      backgroundColor: theme.isDark ? 'rgba(13, 22, 48, 0.86)' : 'rgba(255, 253, 248, 0.88)',
                      borderColor: isCenter
                        ? badgeColor || (theme.isDark ? '#FBBF24' : '#0284C7')
                        : theme.border,
                      borderWidth: isCenter ? 2.2 : 1.2,
                    },
                  ]}
                >
                  {/* Glass Pod Dome Glint */}
                  <View style={[styles.podGlassSheen, { backgroundColor: theme.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.55)' }]} />

                  {/* Top Meta Row */}
                  <View style={styles.podHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      <View style={[styles.clubDot, { backgroundColor: ev.club_accent_color || theme.primary }]} />
                      <Text style={{ fontSize: 11, fontWeight: '900', color: ev.club_accent_color || theme.primary }} numberOfLines={1}>
                        {ev.club_name.toUpperCase()}
                      </Text>
                    </View>
                    {ev.pod_badge && (
                      <View style={[styles.badge, { backgroundColor: badgeColor || theme.primary }]}>
                        <Text style={styles.badgeText}>{ev.pod_badge}</Text>
                      </View>
                    )}
                    <TouchableOpacity onPress={() => toggleBookmark(ev)} style={{ paddingLeft: 6 }}>
                      <Ionicons
                        name={ev.is_bookmarked ? 'bookmark' : 'bookmark-outline'}
                        size={18}
                        color={ev.is_bookmarked ? '#38BDF8' : theme.textMuted}
                      />
                    </TouchableOpacity>
                  </View>

                  {/* Event Title */}
                  <Text style={[styles.podTitle, { color: theme.text }]} numberOfLines={2}>
                    {ev.title}
                  </Text>

                  {/* Date & Venue in College Timezone */}
                  <View style={styles.podMetaRow}>
                    <Ionicons name="calendar-outline" size={14} color={theme.accent} />
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.textMuted }}>
                      {formatCollegeTime(ev.start_at, ev.college_timezone)}
                    </Text>
                  </View>
                  <View style={styles.podMetaRow}>
                    <Ionicons name="location-outline" size={14} color={theme.primary} />
                    <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={1}>
                      {ev.venue} · {ev.participation_type === 'team' ? `Team (${ev.team_min_size}-${ev.team_max_size})` : 'Individual'}
                      {ev.od_enabled ? ' · OD ✓' : ''}
                    </Text>
                  </View>

                  {/* Bottom Frosted Price & Seats Footer */}
                  <View style={[styles.podFooter, { borderTopColor: theme.border }]}>
                    <View style={styles.pricePill}>
                      <Text style={{ fontSize: 15, fontWeight: '900', color: theme.text }}>
                        {formatRupees(ev.effective_fee_paise)}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '800',
                          color: ev.seats.available_seats > 0 ? theme.success : theme.danger,
                        }}
                      >
                        {ev.seats.available_seats > 0
                          ? `${ev.seats.available_seats} / ${ev.seats.usable_seats} seats left`
                          : ev.waitlist_enabled
                          ? `Full · Waitlist (${ev.seats.waitlist_waiting_count})`
                          : 'Sold Out'}
                      </Text>
                      {isCenter && <Ionicons name="arrow-forward-circle" size={22} color={theme.primary} />}
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </Animated.View>

          {/* Right Vertical Wheel Controls & Swipe Hint */}
          <View style={styles.wheelNavControls}>
            <TouchableOpacity
              onPress={() => spinToIndex(activeIdx - 1)}
              disabled={activeIdx <= 0}
              style={[styles.wheelStepBtn, { backgroundColor: theme.cardGlass, opacity: activeIdx <= 0 ? 0.35 : 1 }]}
              accessibilityLabel="Previous event pod"
            >
              <Ionicons name="chevron-up" size={20} color={theme.text} />
            </TouchableOpacity>
            <View style={[styles.podCounterPill, { backgroundColor: theme.cardGlass }]}>
              <Text style={{ color: theme.text, fontWeight: '900', fontSize: 11 }}>
                {activeIdx + 1}/{events.length}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => spinToIndex(activeIdx + 1)}
              disabled={activeIdx >= events.length - 1}
              style={[styles.wheelStepBtn, { backgroundColor: theme.cardGlass, opacity: activeIdx >= events.length - 1 ? 0.35 : 1 }]}
              accessibilityLabel="Next event pod"
            >
              <Ionicons name="chevron-down" size={20} color={theme.text} />
            </TouchableOpacity>
          </View>

          <View style={styles.swipeHint}>
            <Ionicons name="swap-vertical" size={14} color="#FDE68A" />
            <Text style={styles.swipeHintText}>Swipe up or down to spin the wheel · Tap pod to board</Text>
          </View>
        </View>
      )}

      {/* Filter Drawer Modal */}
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
  topBar: { paddingTop: 42, paddingHorizontal: 16, zIndex: 30, maxWidth: 680, width: '100%', alignSelf: 'center' },
  topTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  kicker: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.3,
    color: '#FDE68A',
    backgroundColor: 'rgba(15, 23, 42, 0.56)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    alignSelf: 'flex-start',
    overflow: 'hidden',
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: '#FFFFFF',
    textShadowColor: 'rgba(15, 23, 42, 0.65)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
    marginTop: 2,
  },
  pillAction: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999 },
  iconCircle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1 },
  toolBtn: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stripRow: { gap: 8, paddingVertical: 10 },
  stripChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  wheelStage: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    overflow: 'hidden',
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
    marginBottom: 80,
  },
  rimOverlay: { position: 'absolute', left: 0, top: '4%' },
  podsColumn: { width: '100%', height: 290, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  glassPod: {
    position: 'absolute',
    width: '80%',
    maxWidth: 360,
    borderRadius: 34,
    padding: 18,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 18,
    elevation: 10,
  },
  podGlassSheen: {
    position: 'absolute',
    top: -18,
    left: 24,
    right: 24,
    height: 38,
    borderRadius: 999,
  },
  podHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  clubDot: { width: 8, height: 8, borderRadius: 4 },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  badgeText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
  podTitle: { fontSize: 19, fontWeight: '900', marginBottom: 8 },
  podMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  podFooter: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pricePill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10, backgroundColor: 'rgba(148,163,184,0.16)' },
  wheelNavControls: { position: 'absolute', right: 10, top: '34%', gap: 8, alignItems: 'center', zIndex: 30 },
  wheelStepBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  podCounterPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  swipeHint: {
    position: 'absolute',
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    zIndex: 35,
  },
  swipeHintText: { color: '#FEF3C7', fontSize: 11.5, fontWeight: '700' },
  listCard: { borderRadius: 18, padding: 15, borderWidth: 1 },
  listFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.72)', justifyContent: 'flex-end' },
  filterSheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, borderTopWidth: 1, maxWidth: 540, width: '100%', alignSelf: 'center' },
  filterHeading: { fontSize: 11, fontWeight: '900', letterSpacing: 1, marginTop: 10, marginBottom: 8 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  filterChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  modalBtn: { paddingVertical: 13, borderRadius: 14, alignItems: 'center' },
});
