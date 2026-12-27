import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import {
  apiRequest,
  cacheWalletTickets,
  formatCollegeTime,
  formatRupees,
  loadCachedWalletTickets,
} from '../api/client';
import { LiquidGlassCard } from '../components/LiquidGlass';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { useGraphicsSettings } from '../context/GraphicsSettingsContext';
import { useTheme } from '../theme/ThemeContext';

const STATUS_STYLE: Record<string, { bg: string; label: string }> = {
  valid: { bg: '#059669', label: 'VALID PASS' },
  used: { bg: '#0284C7', label: 'ATTENDED · PUNCHED' },
  cancelled: { bg: '#64748B', label: 'CANCELLED' },
  refunded: { bg: '#D97706', label: 'REFUNDED' },
  pending_payment: { bg: '#7C3AED', label: 'PAYMENT PENDING' },
};

/**
 * Apple Wallet-Style Stacked Digital Boarding Passes with:
 * - Holographic iridescent foil ribbon driven by live device tilt (gyroscope) / smooth sheen
 * - Perforated ticket stub notches & embossed titles
 * - Server-confirmed punch-hole cutout & "ATTENDED ✓" ink stamp when checked in
 * - Solid white high-contrast QR tile (always offline-ready & reliable at venue gates!)
 */
export const WalletScreen: React.FC<{ refreshTick: number }> = ({ refreshTick }) => {
  const { theme } = useTheme();
  const { gyroEnabled } = useGraphicsSettings();
  const [tickets, setTickets] = useState<any[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const foilShift = useRef(new Animated.Value(0)).current;

  // Holographic foil sheen driven by real DeviceMotion tilt on phones (or gentle drift on desktop)
  useEffect(() => {
    if (Platform.OS !== 'web' && gyroEnabled) {
      let sub: { remove: () => void } | null = null;
      let active = true;
      (async () => {
        try {
          const sensors = await import('expo-sensors');
          const dm = sensors.DeviceMotion;
          if (!dm || !active) return;
          if (!(await dm.isAvailableAsync())) return;
          dm.setUpdateInterval(60);
          sub = dm.addListener((d) => {
            const g = Math.max(-1, Math.min(1, (d?.rotation?.gamma || 0) * 1.6));
            foilShift.setValue(g);
          });
        } catch {}
      })();
      return () => {
        active = false;
        sub?.remove();
      };
    }

    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(foilShift, { toValue: 1, duration: 2400, useNativeDriver: true }),
        Animated.timing(foilShift, { toValue: -1, duration: 2400, useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [gyroEnabled, foilShift]);

  const loadTickets = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await apiRequest<any[]>('/api/wallet/tickets');
      setTickets(fresh);
      setOfflineMode(false);
      await cacheWalletTickets(fresh);
      setSavedAt(new Date().toISOString());
      if (fresh.length > 0 && !expandedId) {
        setExpandedId(fresh[0].registration_id || fresh[0].purchase_id);
      }
    } catch {
      const cached = await loadCachedWalletTickets();
      setTickets(cached.tickets);
      setSavedAt(cached.savedAt);
      setOfflineMode(true);
    } finally {
      setRefreshing(false);
    }
  }, [expandedId]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets, refreshTick]);

  const foilTranslateX = foilShift.interpolate({
    inputRange: [-1, 1],
    outputRange: [-70, 70],
  });

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadTickets} />}
    >
      <View style={styles.header}>
        <View>
          <Text style={{ fontSize: 10.5, fontWeight: '900', color: theme.accent, letterSpacing: 1.4 }}>
            HOLOGRAPHIC BOARDING PASSES & QR
          </Text>
          <Text style={{ fontSize: 28, fontWeight: '900', color: theme.text }}>Wallet</Text>
        </View>
        <View style={[styles.offlineBadge, { backgroundColor: offlineMode ? '#D97706' : 'rgba(5,150,105,0.16)' }]}>
          <Ionicons name={offlineMode ? 'cloud-offline' : 'shield-checkmark'} size={14} color={offlineMode ? '#FFF' : '#059669'} />
          <Text style={{ color: offlineMode ? '#FFF' : '#059669', fontWeight: '800', fontSize: 11 }}>
            {offlineMode ? 'Offline Cache' : 'Offline Ready'}
          </Text>
        </View>
      </View>

      {savedAt && (
        <Text style={{ fontSize: 11.5, color: theme.textMuted, marginBottom: 14 }}>
          Stored locally for offline gate scanning. Synced {new Date(savedAt).toLocaleTimeString()}.
        </Text>
      )}

      {tickets.length === 0 ? (
        <LiquidGlassCard isDark={theme.isDark} radius={26} contentStyle={styles.emptyBox}>
          <Ionicons name="wallet-outline" size={44} color={theme.textMuted} />
          <Text style={{ fontSize: 17, fontWeight: '800', color: theme.text, marginTop: 10 }}>No Tickets Yet</Text>
          <Text style={{ color: theme.textMuted, textAlign: 'center', marginTop: 4 }}>
            Register for an event on the Ferris Wheel or buy a Fest Pass to receive your holographic boarding pass here!
          </Text>
        </LiquidGlassCard>
      ) : (
        <View style={{ gap: 16 }}>
          {tickets.map((t) => {
            const key = t.registration_id || t.purchase_id;
            const expanded = expandedId === key;
            const st = STATUS_STYLE[t.wallet_status] || STATUS_STYLE.valid;
            const accent = t.accent_color || '#0284C7';
            const isAttended = t.wallet_status === 'used';

            return (
              <TouchableOpacity
                key={key}
                activeOpacity={0.94}
                onPress={() => setExpandedId(expanded ? null : key)}
              >
                <LiquidGlassCard
                  isDark={theme.isDark}
                  radius={24}
                  accentBorder={accent}
                  style={{ overflow: 'hidden' }}
                >
                  {/* Pass Header Band with Embossed Title & Gyroscope Holographic Foil Shimmer! */}
                  <View style={[styles.passBand, { backgroundColor: accent }]}>
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.holoOverlay,
                        { transform: [{ translateX: foilTranslateX }, { skewX: '-22deg' }] },
                      ]}
                    >
                      <LinearGradient
                        colors={[
                          'rgba(255,255,255,0)',
                          'rgba(255,255,255,0.34)',
                          'rgba(125,211,252,0.28)',
                          'rgba(253,224,71,0.32)',
                          'rgba(255,255,255,0)',
                        ]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={StyleSheet.absoluteFill}
                      />
                    </Animated.View>

                    {/* Server-Confirmed Ticket Punch Hole Cutout when Attended! */}
                    {isAttended && (
                      <View style={[styles.punchHole, { backgroundColor: theme.bg }]} />
                    )}

                    <View style={{ flex: 1 }}>
                      <Text style={styles.passClub}>{t.club_name.toUpperCase()}</Text>
                      <Text style={styles.passTitle} numberOfLines={2}>
                        {t.event_title}
                      </Text>
                    </View>
                    <View style={[styles.statusPill, { backgroundColor: st.bg }]}>
                      <Text style={styles.statusText}>{st.label}</Text>
                    </View>
                  </View>

                  {/* Perforated Ticket Stub Notches */}
                  <View style={styles.perfRow}>
                    <View style={[styles.notch, { backgroundColor: theme.bg, left: -11 }]} />
                    <View style={[styles.dashLine, { borderColor: theme.border }]} />
                    <View style={[styles.notch, { backgroundColor: theme.bg, right: -11 }]} />
                  </View>

                  {/* Pass Fields */}
                  <View style={styles.passBody}>
                    {isAttended && (
                      <View style={styles.attendedStamp} pointerEvents="none">
                        <Text style={styles.attendedStampText}>ATTENDED ✓</Text>
                      </View>
                    )}

                    <View style={styles.fieldRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>DATE & TIME</Text>
                        <Text style={[styles.fieldVal, { color: theme.text }]}>
                          {formatCollegeTime(t.start_at, t.college_timezone)}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>VENUE</Text>
                        <Text style={[styles.fieldVal, { color: theme.text }]} numberOfLines={1}>
                          {t.venue}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.fieldRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>PASS HOLDER</Text>
                        <Text style={[styles.fieldVal, { color: theme.text }]}>
                          {t.holder_name} {t.holder_reg_number ? `(${t.holder_reg_number})` : ''}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.fieldLabel}>PRICE / OD</Text>
                        <Text style={[styles.fieldVal, { color: theme.text }]}>
                          {formatRupees(t.amount_paise)} {t.od_enabled ? '· OD ✓' : ''}
                        </Text>
                      </View>
                    </View>

                    {/* Solid White High-Contrast QR Tile (reliable gate scanning!) */}
                    {expanded && t.qr_enabled && t.qr_code_payload && (
                      <View style={styles.qrSection}>
                        <View style={styles.qrFrame}>
                          <QrCodeSvg value={t.qr_code_payload} size={176} />
                        </View>
                        <Text style={{ fontSize: 11, color: theme.textMuted, marginTop: 8, textAlign: 'center' }}>
                          Fixed signed ticket QR linked to your verified College ID. Show at venue gate.
                        </Text>
                        <Text
                          selectable
                          style={{ fontSize: 10, color: theme.primary, marginTop: 4, fontFamily: 'monospace' }}
                          numberOfLines={1}
                        >
                          {t.qr_code_payload}
                        </Text>
                      </View>
                    )}

                    {!expanded && (
                      <Text style={{ fontSize: 11.5, color: theme.primary, fontWeight: '800', textAlign: 'center', marginTop: 6 }}>
                        Tap pass to {t.qr_code_payload ? 'show signed QR code' : 'view details'}
                      </Text>
                    )}
                  </View>
                </LiquidGlassCard>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 52, paddingBottom: 110, maxWidth: 560, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  offlineBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  emptyBox: { padding: 34, alignItems: 'center' },
  passBand: {
    padding: 16,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    position: 'relative',
    overflow: 'hidden',
  },
  holoOverlay: {
    position: 'absolute',
    top: -12,
    bottom: -12,
    width: 140,
    left: '35%',
  },
  punchHole: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.65)',
  },
  passClub: { color: 'rgba(255,255,255,0.88)', fontSize: 10, fontWeight: '900', letterSpacing: 1.3 },
  passTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 2,
    textShadowColor: 'rgba(0,0,0,0.32)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  statusPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  statusText: { color: '#FFF', fontSize: 9.5, fontWeight: '900', letterSpacing: 0.6 },
  perfRow: { height: 20, justifyContent: 'center', position: 'relative' },
  notch: { position: 'absolute', width: 22, height: 22, borderRadius: 11 },
  dashLine: { borderBottomWidth: 1.5, borderStyle: 'dashed', marginHorizontal: 18 },
  passBody: { padding: 16, gap: 10, position: 'relative' },
  attendedStamp: {
    position: 'absolute',
    right: 14,
    top: 10,
    borderWidth: 2,
    borderColor: 'rgba(16, 185, 129, 0.72)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    transform: [{ rotate: '-10deg' }],
    zIndex: 5,
  },
  attendedStampText: { color: '#10B981', fontWeight: '900', fontSize: 10, letterSpacing: 1.2 },
  fieldRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  fieldLabel: { fontSize: 9.5, fontWeight: '900', color: '#94A3B8', letterSpacing: 0.9 },
  fieldVal: { fontSize: 13, fontWeight: '800', marginTop: 2 },
  qrSection: { alignItems: 'center', marginTop: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(148,163,184,0.2)' },
  qrFrame: {
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 18,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    elevation: 4,
  },
});
