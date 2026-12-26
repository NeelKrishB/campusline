import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest, formatCollegeTime } from '../api/client';
import { useTheme } from '../theme/ThemeContext';

/**
 * Section 9: Apple Calendar-style Campus Calendar with two views:
 * - College: all college events, registration deadlines, and host key dates.
 * - Personal: registered events by default, plus toggles to layer My Clubs & Bookmarked events.
 */
export const CalendarScreen: React.FC<{ onOpenEvent: (eventId: string) => void; refreshTick: number }> = ({
  onOpenEvent,
  refreshTick,
}) => {
  const { theme } = useTheme();
  const [view, setView] = useState<'college' | 'personal'>('college');
  const [includeClubs, setIncludeClubs] = useState(true);
  const [includeBookmarked, setIncludeBookmarked] = useState(true);
  const [tag, setTag] = useState<string | null>(null);
  const [data, setData] = useState<{ college_timezone: string; items: any[] }>({
    college_timezone: 'Asia/Kolkata',
    items: [],
  });
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);

  const loadCalendar = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        view,
        include_my_clubs: String(includeClubs),
        include_bookmarked: String(includeBookmarked),
      });
      if (tag) params.append('tag', tag);
      const res = await apiRequest(`/api/calendar?${params.toString()}`);
      setData(res);
    } catch {}
  }, [view, includeClubs, includeBookmarked, tag]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar, refreshTick]);

  // Build Apple Calendar-style 14-day horizontal ribbon + grouped day agenda
  const days = useMemo(() => {
    const out: { key: string; weekday: string; dayNum: string; count: number }[] = [];
    const now = new Date();
    const counts: Record<string, number> = {};
    for (const item of data.items) {
      const k = new Date(item.start_at).toISOString().slice(0, 10);
      counts[k] = (counts[k] || 0) + 1;
    }
    for (let i = 0; i < 16; i++) {
      const d = new Date(now.getTime() + i * 86400000);
      const key = d.toISOString().slice(0, 10);
      out.push({
        key,
        weekday: d.toLocaleDateString('en-US', { weekday: 'short' }),
        dayNum: String(d.getDate()),
        count: counts[key] || 0,
      });
    }
    return out;
  }, [data.items]);

  const filteredItems = useMemo(() => {
    if (!selectedDayKey) return data.items;
    return data.items.filter((i) => new Date(i.start_at).toISOString().slice(0, 10) === selectedDayKey);
  }, [data.items, selectedDayKey]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <Text style={{ fontSize: 11, fontWeight: '900', color: theme.accent, letterSpacing: 1.2 }}>
        TIMEZONE · {data.college_timezone}
      </Text>
      <Text style={{ fontSize: 28, fontWeight: '900', color: theme.text, marginBottom: 14 }}>Calendar</Text>

      {/* Apple Calendar Segmented Switch: College vs Personal */}
      <View style={[styles.segmentWrap, { backgroundColor: theme.card, borderColor: theme.border }]}>
        {(['college', 'personal'] as const).map((v) => (
          <TouchableOpacity
            key={v}
            onPress={() => setView(v)}
            style={[styles.segmentBtn, view === v && { backgroundColor: '#EF4444' }]}
          >
            <Text style={{ color: view === v ? '#FFF' : theme.text, fontWeight: '800', fontSize: 13.5 }}>
              {v === 'college' ? 'College View' : 'Personal View'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Personal Layer Toggles */}
      {view === 'personal' && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
          <TouchableOpacity
            onPress={() => setIncludeClubs((v) => !v)}
            style={[styles.togglePill, { backgroundColor: includeClubs ? theme.primarySoft : theme.card, borderColor: includeClubs ? theme.primary : theme.border }]}
          >
            <Ionicons name={includeClubs ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={includeClubs ? theme.primary : theme.textMuted} />
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>+ My Clubs’ Events</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setIncludeBookmarked((v) => !v)}
            style={[styles.togglePill, { backgroundColor: includeBookmarked ? theme.primarySoft : theme.card, borderColor: includeBookmarked ? theme.primary : theme.border }]}
          >
            <Ionicons name={includeBookmarked ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={includeBookmarked ? theme.primary : theme.textMuted} />
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>+ Bookmarked</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Tag Filters */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginBottom: 14 }}>
        {[null, 'Tech', 'Cultural', 'Games', 'Others'].map((t) => (
          <TouchableOpacity
            key={String(t)}
            onPress={() => setTag(t)}
            style={[styles.tagChip, { backgroundColor: tag === t ? theme.primary : theme.card, borderColor: theme.border }]}
          >
            <Text style={{ color: tag === t ? '#FFF' : theme.text, fontSize: 12, fontWeight: '800' }}>{t || 'All Tags'}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Apple Calendar Day Strip */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 18 }}>
        <TouchableOpacity
          onPress={() => setSelectedDayKey(null)}
          style={[styles.dayCell, { backgroundColor: selectedDayKey === null ? '#EF4444' : theme.card, borderColor: theme.border }]}
        >
          <Text style={{ fontSize: 10, fontWeight: '800', color: selectedDayKey === null ? '#FEE2E2' : theme.textMuted }}>ALL</Text>
          <Text style={{ fontSize: 16, fontWeight: '900', color: selectedDayKey === null ? '#FFF' : theme.text }}>∞</Text>
        </TouchableOpacity>
        {days.map((d) => {
          const active = selectedDayKey === d.key;
          return (
            <TouchableOpacity
              key={d.key}
              onPress={() => setSelectedDayKey(active ? null : d.key)}
              style={[styles.dayCell, { backgroundColor: active ? '#EF4444' : theme.card, borderColor: theme.border }]}
            >
              <Text style={{ fontSize: 10, fontWeight: '800', color: active ? '#FEE2E2' : theme.textMuted }}>{d.weekday}</Text>
              <Text style={{ fontSize: 17, fontWeight: '900', color: active ? '#FFF' : theme.text }}>{d.dayNum}</Text>
              <View style={{ flexDirection: 'row', gap: 3, marginTop: 3 }}>
                {Array.from({ length: Math.min(3, d.count) }).map((_, idx) => (
                  <View key={idx} style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: active ? '#FFF' : '#EF4444' }} />
                ))}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Agenda Cards */}
      <View style={{ gap: 10 }}>
        {filteredItems.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ color: theme.textMuted, fontWeight: '700' }}>No scheduled events or key dates for this filter.</Text>
          </View>
        ) : (
          filteredItems.map((item) => (
            <TouchableOpacity
              key={item.id}
              onPress={() => onOpenEvent(item.event_id)}
              style={[styles.agendaRow, { backgroundColor: theme.card, borderColor: theme.border }]}
            >
              <View style={[styles.colorBar, { backgroundColor: item.color }]} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 10.5, fontWeight: '900', color: item.color }}>
                    {item.source_badge.toUpperCase()} · {item.club_name}
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>
                    {formatCollegeTime(item.start_at, data.college_timezone)}
                  </Text>
                </View>
                <Text style={{ fontSize: 15, fontWeight: '900', color: theme.text, marginTop: 3 }}>{item.title}</Text>
                {item.venue ? (
                  <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>{item.venue}</Text>
                ) : null}
              </View>
            </TouchableOpacity>
          ))
        )}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 50, paddingBottom: 110, maxWidth: 640, width: '100%', alignSelf: 'center' },
  segmentWrap: { flexDirection: 'row', borderRadius: 16, padding: 4, borderWidth: 1, marginBottom: 12, shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 10, elevation: 4 },
  segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: 12, alignItems: 'center' },
  togglePill: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: 12, borderWidth: 1 },
  tagChip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  dayCell: { width: 56, height: 70, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center', shadowColor: '#020617', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.10, shadowRadius: 8, elevation: 3 },
  agendaRow: { flexDirection: 'row', borderRadius: 18, borderWidth: 1, overflow: 'hidden', padding: 13, gap: 12, alignItems: 'center', shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.12, shadowRadius: 14, elevation: 5 },
  colorBar: { width: 5, height: '100%', minHeight: 48, borderRadius: 4 },
  emptyCard: { borderRadius: 20, padding: 26, borderWidth: 1, alignItems: 'center', shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.10, shadowRadius: 14, elevation: 4 },
});
