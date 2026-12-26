import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest, formatRupees } from '../api/client';
import { useTheme } from '../theme/ThemeContext';

export interface PaymentOrderPayload {
  id: string;
  provider: string;
  order_id: string;
  amount_paise: number;
  currency: string;
  razorpay_key_id: string;
  event_title: string;
  payee_name?: string;
}

interface Props {
  visible: boolean;
  payment: PaymentOrderPayload | null;
  holdExpiresAt?: string | null;
  onClose: () => void;
  onSuccess: (result: any) => void;
  onFailure: (message: string) => void;
}

export const RazorpayCheckoutModal: React.FC<Props> = ({
  visible,
  payment,
  holdExpiresAt,
  onClose,
  onSuccess,
  onFailure,
}) => {
  const { theme } = useTheme();
  const [method, setMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [busy, setBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(600);

  useEffect(() => {
    if (!visible || !holdExpiresAt) return;
    const update = () => {
      const diff = Math.max(0, Math.floor((new Date(holdExpiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [visible, holdExpiresAt]);

  if (!payment) return null;

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;

  const triggerOutcome = async (outcome: 'success' | 'fail' | 'abandon') => {
    setBusy(true);
    try {
      const res = await apiRequest(`/api/payments/simulate/${payment.order_id}`, {
        method: 'POST',
        body: { outcome, payment_method: method },
      });
      if (outcome === 'success' && res.confirmed) {
        onSuccess(res);
      } else if (outcome === 'success' && res.auto_refunded) {
        onFailure('Seat hold expired while paying and no seats remained — automatic refund initiated!');
      } else if (outcome === 'fail') {
        onFailure('Payment failed at bank. Your held seat has been released — tap Retry to try again.');
      } else {
        onClose();
      }
    } catch (e: any) {
      onFailure(e.message || 'Payment verification failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="shield-checkmark" size={18} color="#2563EB" />
                <Text style={[styles.brand, { color: theme.text }]}>Razorpay Test Checkout</Text>
              </View>
              <Text style={[styles.sub, { color: theme.textMuted }]}>
                {payment.event_title} · Payee: {payment.payee_name || 'Campus Club'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={theme.textMuted} />
            </TouchableOpacity>
          </View>

          <View style={[styles.amountBox, { backgroundColor: theme.primarySoft }]}>
            <View>
              <Text style={{ fontSize: 12, color: theme.textMuted }}>Amount Payable (INR)</Text>
              <Text style={{ fontSize: 28, fontWeight: '800', color: theme.text }}>
                {formatRupees(payment.amount_paise)}
              </Text>
            </View>
            {holdExpiresAt ? (
              <View style={[styles.timerPill, { backgroundColor: secondsLeft < 120 ? '#DC2626' : '#0284C7' }]}>
                <Ionicons name="time-outline" size={14} color="#FFF" />
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>
                  Seat held {mins}:{secs < 10 ? `0${secs}` : secs}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>PAYMENT METHOD</Text>
          <View style={styles.methodRow}>
            {(['upi', 'card', 'netbanking'] as const).map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => setMethod(m)}
                style={[
                  styles.methodChip,
                  {
                    borderColor: method === m ? theme.primary : theme.border,
                    backgroundColor: method === m ? theme.primarySoft : theme.card,
                  },
                ]}
              >
                <Ionicons
                  name={m === 'upi' ? 'phone-portrait-outline' : m === 'card' ? 'card-outline' : 'business-outline'}
                  size={16}
                  color={method === m ? theme.primary : theme.textMuted}
                />
                <Text style={{ color: method === m ? theme.primary : theme.text, fontWeight: '700', fontSize: 13 }}>
                  {m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : 'NetBanking'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.securityNote, { color: theme.textMuted }]}>
            Server-verified HMAC-SHA256 signature & idempotent webhook flow. Order ID: {payment.order_id}
          </Text>

          {busy ? (
            <ActivityIndicator size="large" color={theme.primary} style={{ marginVertical: 20 }} />
          ) : (
            <View style={{ gap: 10 }}>
              <TouchableOpacity style={styles.payBtn} onPress={() => triggerOutcome('success')}>
                <Ionicons name="lock-closed" size={16} color="#FFF" />
                <Text style={styles.payBtnText}>
                  Pay {formatRupees(payment.amount_paise)} via {method.toUpperCase()}
                </Text>
              </TouchableOpacity>

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: theme.danger }]}
                  onPress={() => triggerOutcome('fail')}
                >
                  <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 12 }}>
                    Simulate Failure (Frees Seat)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: theme.border }]}
                  onPress={() => triggerOutcome('abandon')}
                >
                  <Text style={{ color: theme.textMuted, fontWeight: '600', fontSize: 12 }}>
                    Leave Open (Hold 10m)
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    padding: 22,
    borderTopWidth: 1.5,
    maxWidth: 540,
    width: '100%',
    alignSelf: 'center',
    shadowColor: '#020617',
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.28,
    shadowRadius: 24,
    elevation: 16,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 16 },
  brand: { fontSize: 18, fontWeight: '800' },
  sub: { fontSize: 13, marginTop: 2 },
  closeBtn: { padding: 4 },
  amountBox: {
    borderRadius: 18,
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 1, marginBottom: 8 },
  methodRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  methodChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  securityNote: { fontSize: 11, marginBottom: 16, lineHeight: 16 },
  payBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  payBtnText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
