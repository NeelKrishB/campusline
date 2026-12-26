import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, ImageStyle, Platform, StyleProp, View } from 'react-native';
import { getAccessToken, getApiBaseUrl } from '../api/client';

interface Props {
  path: string; // e.g. /api/verification/{id}/image/id_card
  style?: StyleProp<ImageStyle>;
  resizeMode?: 'cover' | 'contain';
}

/**
 * Cross-platform authenticated image component for private AES-encrypted ID cards & selfies.
 * On Web, standard <img> tags cannot pass Authorization headers, so we fetch with Bearer JWT
 * and convert to an ephemeral Blob URL (cleaned up on unmount).
 * Every load triggers the server's immutable IdImageAccessLog audit trail.
 */
export const AuthImage: React.FC<Props> = ({ path, style, resizeMode = 'cover' }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    (async () => {
      const tok = await getAccessToken();
      if (!active || !tok) return;
      const fullUrl = `${getApiBaseUrl()}${path}`;

      if (Platform.OS === 'web') {
        try {
          const res = await fetch(fullUrl, { headers: { Authorization: `Bearer ${tok}` } });
          if (!res.ok) return;
          const blob = await res.blob();
          objectUrl = URL.createObjectURL(blob);
          if (active) setSrc(objectUrl);
        } catch {}
      } else {
        setToken(tok);
        setSrc(fullUrl);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  if (!src) {
    return (
      <View style={[style as any, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#1E293B' }]}>
        <ActivityIndicator color="#38BDF8" />
      </View>
    );
  }

  return (
    <Image
      source={
        Platform.OS === 'web'
          ? { uri: src }
          : { uri: src, headers: token ? { Authorization: `Bearer ${token}` } : undefined }
      }
      style={style}
      resizeMode={resizeMode}
    />
  );
};
