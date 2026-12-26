import React, { useCallback, useEffect, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  apiRequest,
  cacheWalletTickets,
  formatCollegeTime,
  formatRupees,
  loadCachedWalletTickets,
} from '../api/client';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { useTheme } from '../theme/ThemeContext';

const STATUS_STYLE: Record<string, { bg: string; label: string }> = {
  valid: { bg: '#059669', label: 'VALID PASS' },
  used: { bg: '#0284C7', label: 'USED · CHECKED IN' },
  cancelled: { bg: '#64748B', label: 'CANCELLED' },
  refunded: { bg: '#D97706', label: 'REFUNDED' },
  pending_payment: { bg: '#7C3AED', label: 'PAYMENT PENDING' },
};

/**
 * Section 9: Apple Wallet-style stacked passes & signed QR tickets.
 * Automatically caches tickets locally so passes & QR codes open reliably offline!
 */
export const WalletScreen: React.FC<{ refreshTick: number }> = ({ refreshTick }) => {
  const { theme } = useTheme();
  const [tickets, setTickets] = useState<any[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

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

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadTickets} />}
    >
      <View style={styles.header}>
        <View>
          <Text style={{ fontSize: 11, fontWeight: '900', color: theme.accent, letterSpacing: 1.3 }}>
            BOARDING PASSES & QR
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
          Tickets are stored locally for offline gate scanning. Synced {new Date(savedAt).toLocaleTimeString()}.
        </Text>
      )}

      {tickets.length === 0 ? (
        <View style={[styles.emptyBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Ionicons name="wallet-outline" size={44} color={theme.textMuted} />
          <Text style={{ fontSize: 17, fontWeight: '800', color: theme.text, marginTop: 10 }}>No Tickets Yet</Text>
          <Text style={{ color: theme.textMuted, textAlign: 'center', marginTop: 4 }}>
            Register for an event on the Ferris Wheel or buy a Fest Pass to receive your boarding pass here!
          </Text>
        </View>
      ) : (
        <View style={{ gap: 14 }}>
          {tickets.map((t) => {
            const key = t.registration_id || t.purchase_id;
            const expanded = expandedId === key;
            const st = STATUS_STYLE[t.wallet_status] || STATUS_STYLE.valid;
            const accent = t.accent_color || '#0284C7';

            return (
              <TouchableOpacity
                key={key}
                activeOpacity={0.94}
                onPress={() => setExpandedId(expanded ? null : key)}
                style={[styles.passCard, { backgroundColor: theme.card, borderColor: accent }]}
              >
                {/* Pass Header Band (Apple Wallet Boarding Pass style) */}
                <View style={[styles.passBand, { backgroundColor: accent }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.passClub}>{t.club_name.toUpperCase()}</Text>
                    <Text style={styles.passTitle} numberOfLines={2}>{t.event_title}</Text>
                  </View>
                  <View style={[styles.statusPill, { backgroundColor: st.bg }]}>
                    <Text style={styles.statusText}>{st.label}</Text>
                  </View>
                </View>

                {/* Perforated Ticket Notches */}
                <View style={styles.perfRow}>
                  <View style={[styles.notch, { backgroundColor: theme.bg, left: -10 }]} />
                  <View style={[styles.dashLine, { borderColor: theme.border }]} />
                  <View style={[styles.notch, { backgroundColor: theme.bg, right: -10 }]} />
                </View>

                {/* Pass Fields */}
                <View style={styles.passBody}>
                  <View style={styles.fieldRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>DATE & TIME</Text>
                      <Text style={[styles.fieldVal, { color: theme.text }]}>
                        {formatCollegeTime(t.start_at, t.college_timezone)}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>VENUE</Text>
                      <Text style={[styles.fieldVal, { color: theme.text }]} numberOfLines={1}>{t.venue}</Text>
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

                  {expanded && t.qr_enabled && t.qr_code_payload && (
                    <View style={styles.qrSection}>
                      <View style={styles.qrFrame}>
                        <QrCodeSvg value={t.qr_code_payload} size={172} />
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
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 50, paddingBottom: 110, maxWidth: 560, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  offlineBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  emptyBox: { borderRadius: 24, padding: 32, borderWidth: 1, alignItems: 'center', marginTop: 20, shadowColor: '#020617', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.14, shadowRadius: 16, elevation: 6 },
  passCard: {
    borderRadius: 26,
    borderWidth: 1.5,
    overflow: 'hidden',
    shadowColor: '#020617',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.24,
    shadowRadius: 20,
    elevation: 10,
  },
  passBand: { padding: 18, flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.16)' },
  passClub: { color: 'rgba(255,255,255,0.88)', fontSize: 10, fontWeight: '900', letterSpacing: 1.3 },
  passTitle: { color: '#FFF', fontSize: 18.5, fontWeight: '900', marginTop: 3 },
  statusPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  statusText: { color: '#FFF', fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
  perfRow: { height: 22, justifyContent: 'center', position: 'relative' },
  notch: { position: 'absolute', width: 22, height: 22, borderRadius: 11 },
  dashLine: { borderBottomWidth: 1.5, borderStyle: 'dashed', marginHorizontal: 18 },
  passBody: { padding: 16, gap: 10 },
  fieldRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  fieldLabel: { fontSize: 10, fontWeight: '800', color: '#94A3B8', letterSpacing: 0.9 },
  fieldVal: { fontSize: 13.5, fontWeight: '800', marginTop: 2 },
  qrSection: { alignItems: 'center', marginTop: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: 'rgba(148,163,184,0.22)' },
  qrFrame: { padding: 14, backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 2, borderColor: 'rgba(217, 160, 52, 0.45)', shadowColor: '#020617', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.14, shadowRadius: 12, elevation: 5 },
});
