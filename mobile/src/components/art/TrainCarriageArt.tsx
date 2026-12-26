import React, { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Scene3DViewport } from '../../graphics3d';
import {
  createTrainCarriageController,
  type TrainCarriageSharedState,
} from '../../graphics3d/scenes/TrainCarriageScene';

interface BackdropProps {
  isDark: boolean;
  /** Increment ONLY on confirmed sent message to fly the 3D origami paper aeroplane out the window! */
  planeLaunchKey?: number;
  paused?: boolean;
}

/**
 * Phase 6B: Immersive 3D Train Carriage Interior Backdrop + Physical 3D Paper Aeroplane Flight.
 * Renders plush seats, mahogany sidewalls, reflective windows with rushing exterior landscape,
 * overhead luggage racks, swaying grab handles, seated rigged `passenger.glb` commuters,
 * and launches a real 3D folded paper aeroplane out the window on sent messages without delaying chat.
 */
export const TrainCarriageBackdrop: React.FC<BackdropProps> = ({
  isDark,
  planeLaunchKey = 0,
  paused = false,
}) => {
  const sharedRef = useRef<TrainCarriageSharedState>({ planeLaunchKey: 0 });

  useEffect(() => {
    sharedRef.current.planeLaunchKey = planeLaunchKey;
  }, [planeLaunchKey]);

  const controllerFactory = useCallback(
    () => createTrainCarriageController(sharedRef),
    []
  );

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Scene3DViewport
        sceneId="train_carriage_interior_3d"
        isDark={isDark}
        paused={paused}
        controllerFactory={controllerFactory}
        fallback={
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: isDark ? '#12182C' : '#EFE5D5' },
            ]}
          />
        }
      />
      {/* Subtle translucent readability veil so chat bubbles stay ultra-legible over 3D carriage */}
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: isDark ? 'rgba(6, 11, 24, 0.30)' : 'rgba(246, 241, 231, 0.24)' },
        ]}
      />
    </View>
  );
};

interface PlaneProps {
  launchKey: number;
}

/**
 * Preserved export for backward compatibility; the 3D origami aeroplane now flies directly
 * inside the 3D TrainCarriageBackdrop WebGL/Expo-GL scene through the panoramic window!
 */
export const PaperAeroplaneFlight: React.FC<PlaneProps> = () => null;
