import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { mediaSource } from '../lib/mediaSource';
import { useSession } from '../lib/session';

/** A person's face, round, or a silhouette until one is cropped. */
export function FaceAvatar({ faceId, size }: { faceId: string | null; size: number }) {
  const { palette } = useSession();
  const auth = useMediaAuth();
  return (
    <View
      style={[
        styles.circle,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: palette.surfaceRaised },
      ]}
    >
      {faceId && auth ? (
        <Image
          source={mediaSource(auth, `/people/faces/${faceId}/thumbnail`)}
          onError={retryMediaAuth}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={160}
          cachePolicy="memory-disk"
        />
      ) : (
        <Ionicons name="person" size={size * 0.42} color={palette.textTertiary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
