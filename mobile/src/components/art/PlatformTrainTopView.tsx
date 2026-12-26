import React, { useCallback } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Scene3DViewport } from '../../graphics3d';
import { createPlatformTrainController } from '../../graphics3d/scenes/PlatformTrainScene';

interface Props {
  isDark: boolean;
  clubName: string;
  accentColor: string;
  forumCount: number;
  eventCount: number;
  onOpenForums: () => void;
  onOpenEvents: () => void;
}

/**
 * Phase 6A: Physical 3D Railway Platform & Express Train (Preserves exact 30/70 layout).
 * - Full-bleed elevated 3D railway world: Left 30% shows our Blender `train_locomotive.glb`
 *   on gravel ballast, wooden sleepers & steel rails; Right 70% shows the stone station platform,
 *   safety yellow line, benches, station clock, and animated rigged `passenger.glb` commuters.
 * - Two interactive architectural floor tiles (Forums & Events) anchored over the right 70% platform.
 */
export const PlatformTrainTopView: React.FC<Props> = ({
  isDark,
  clubName,
  accentColor,
  forumCount,
  eventCount,
  onOpenForums,
  onOpenEvents,
}) => {
  const controllerFactory = useCallback(
    () => createPlatformTrainController(accentColor),
    [accentColor]
  );

  return (
    <View style={[styles.container, { backgroundColor: isDark ? '#080F20' : '#D2CABD' }]}>
      {/* Live Full-Bleed 3D Railway Platform & Express Train Scene */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Scene3DViewport
          sceneId="club_platform_train_3d"
          isDark={isDark}
          controllerFactory={controllerFactory}
          fallback={
            <View style={{ flex: 1, backgroundColor: isDark ? '#0B1226' : '#E2D8C8' }} />
          }
        />
      </View>

      {/* Left 30% open unobstructed window onto the 3D Express Train & Tracks */}
      <View style={styles.leftTrainWindow} pointerEvents="none">
        <View style={styles.trackBadge}>
          <Ionicons name="train" size={11} color="#FDE68A" />
          <Text style={styles.trackBadgeText}>TRACK 1</Text>
        </View>
      </View>

      {/* Right 70% Platform Floor Interactive Architectural Tiles (Forums & Events) */}
      <View style={styles.rightPlatformZone}>
        <View
          style={[
            styles.stationSign,
            {
              backgroundColor: isDark ? 'rgba(9, 16, 36, 0.84)' : 'rgba(255, 252, 245, 0.88)',
              borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : 'rgba(146, 64, 14, 0.3)',
            },
          ]}
        >
          <Text style={[styles.platformLabel, { color: isDark ? '#FBBF24' : '#92400E' }]} numberOfLines={1}>
            PLATFORM 1 · {clubName.toUpperCase()}
          </Text>
          <Text style={{ fontSize: 11.5, color: isDark ? '#CBD5E1' : '#475569', marginTop: 2 }}>
            Board the 3D express train for club forums, or take the promenade to the 3D Ferris Wheel
          </Text>
        </View>

        {/* Floor Tile 1: FORUMS (steps inside the express train!) */}
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={onOpenForums}
          style={[
            styles.floorTile,
            {
              backgroundColor: isDark ? 'rgba(13, 24, 52, 0.86)' : 'rgba(255, 253, 248, 0.90)',
              borderColor: accentColor,
            },
          ]}
        >
          <View style={styles.tileTopRow}>
            <View style={[styles.tileBadge, { backgroundColor: `${accentColor}26` }]}>
              <Ionicons name="train" size={22} color={accentColor} />
            </View>
            <View style={styles.doorHint}>
              <Ionicons name="arrow-back" size={13} color="#F59E0B" />
              <Text style={{ color: '#F59E0B', fontWeight: '900', fontSize: 10.5 }}>BOARD TRAIN</Text>
            </View>
          </View>
          <Text style={[styles.tileTitle, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>Forums</Text>
          <Text style={[styles.tileDesc, { color: isDark ? '#CBD5E1' : '#475569' }]}>
            Step inside the 3D express carriage — departure board with Public, Private & Hidden forums.
          </Text>
          <View style={styles.tileFooter}>
            <Text style={{ fontWeight: '800', color: accentColor, fontSize: 12.5 }}>
              {forumCount} accessible {forumCount === 1 ? 'forum' : 'forums'}
            </Text>
            <Ionicons name="chevron-forward" size={18} color={accentColor} />
          </View>
        </TouchableOpacity>

        {/* Floor Tile 2: EVENTS (opens 3D London Eye filtered to this club!) */}
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={onOpenEvents}
          style={[
            styles.floorTile,
            {
              backgroundColor: isDark ? 'rgba(13, 24, 52, 0.86)' : 'rgba(255, 253, 248, 0.90)',
              borderColor: '#F59E0B',
            },
          ]}
        >
          <View style={styles.tileTopRow}>
            <View style={[styles.tileBadge, { backgroundColor: 'rgba(245, 158, 11, 0.20)' }]}>
              <Ionicons name="aperture" size={22} color="#F59E0B" />
            </View>
            <View style={styles.doorHint}>
              <Text style={{ color: '#38BDF8', fontWeight: '900', fontSize: 10.5 }}>3D WHEEL</Text>
              <Ionicons name="arrow-forward" size={13} color="#38BDF8" />
            </View>
          </View>
          <Text style={[styles.tileTitle, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>Events</Text>
          <Text style={[styles.tileDesc, { color: isDark ? '#CBD5E1' : '#475569' }]}>
            Launch the 3D London Eye Ferris Wheel filtered exclusively to {clubName}.
          </Text>
          <View style={styles.tileFooter}>
            <Text style={{ fontWeight: '800', color: '#F59E0B', fontSize: 12.5 }}>
              {eventCount} active {eventCount === 1 ? 'event' : 'events'}
            </Text>
            <Ionicons name="chevron-forward" size={18} color="#F59E0B" />
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    minHeight: 480,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(217, 160, 52, 0.45)',
    position: 'relative',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 18,
    elevation: 10,
  },
  leftTrainWindow: {
    width: '30%',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 14,
  },
  trackBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(11, 19, 43, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.55)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  trackBadgeText: { color: '#FDE68A', fontSize: 9.5, fontWeight: '900', letterSpacing: 1 },
  rightPlatformZone: {
    width: '70%',
    padding: 14,
    gap: 12,
    justifyContent: 'center',
  },
  stationSign: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  platformLabel: { fontSize: 11, fontWeight: '900', letterSpacing: 1.2 },
  floorTile: {
    borderRadius: 18,
    padding: 14,
    borderWidth: 1.8,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 6,
  },
  tileTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  tileBadge: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  doorHint: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tileTitle: { fontSize: 19, fontWeight: '900', marginBottom: 4 },
  tileDesc: { fontSize: 12, lineHeight: 17 },
  tileFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
});
