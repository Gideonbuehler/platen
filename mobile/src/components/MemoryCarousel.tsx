import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { mediaSource } from '../lib/mediaSource';
import { thumbhashSource } from '../lib/thumbhash';
import { setStory } from '../lib/memoryStory';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Memory } from '../types';
import Reanimated, { FadeInRight } from 'react-native-reanimated';
import { PressableScale } from './PressableScale';
import { Scrim } from './Scrim';

const CARD_WIDTH = 296;
const CARD_HEIGHT = 184;

/**
 * "On this day" at the top of For You: a card per year, swiped through sideways,
 * each opening that day as a story (app/memory.tsx).
 *
 * Renders nothing when there is nothing to show. A section saying you took no
 * photos on this date in earlier years costs a slab of screen to say nothing.
 */
export function MemoryCarousel({ memories }: { memories: Memory[] }) {
  const { palette } = useSession();
  const router = useRouter();
  const auth = useMediaAuth();
  const styles = makeStyles(palette);
  const shown = memories.filter((memory) => memory.assets.length > 0);
  if (shown.length === 0 || !auth) return null;

  const open = (index: number) => {
    setStory(shown, index);
    router.push('/memory');
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // One card at a time, snapping, with the next peeking in from the edge.
      snapToInterval={CARD_WIDTH + spacing.md}
      decelerationRate="fast"
      contentContainerStyle={styles.row}
    >
      {shown.map((memory, index) => {
        const cover = memory.assets.find((asset) => asset.type === 'image') ?? memory.assets[0]!;
        return (
          <Reanimated.View key={memory.year} entering={FadeInRight.duration(420).delay(index * 60)}>
            <PressableScale
              style={styles.card}
              onPress={() => open(index)}
              accessibilityLabel={`${memory.yearsAgo} years ago today, ${memory.assetCount} photos. Plays as a story.`}
            >
              {/* Its colours at once, under the thumbnail and then the preview. */}
              <Image
                source={thumbhashSource(cover.thumbhash)}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory"
              />
              <Image
                source={mediaSource(auth, `/assets/${cover.id}/preview`, cover.updatedAt)}
                placeholder={mediaSource(auth, `/assets/${cover.id}/thumbnail`, cover.updatedAt)}
                placeholderContentFit="cover"
                onError={retryMediaAuth}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={200}
                cachePolicy="memory-disk"
              />
              <Scrim from="bottom" opacity={0.78} />

              <View style={styles.play}>
                <Ionicons name="play" size={16} color="#fff" />
              </View>

              <View style={styles.caption}>
                <Text style={styles.years}>
                  {memory.yearsAgo === 1 ? 'A year ago today' : `${memory.yearsAgo} years ago today`}
                </Text>
                <Text style={styles.count}>
                  {memory.year} · {memory.assetCount} {memory.assetCount === 1 ? 'photo' : 'photos'}
                </Text>
              </View>
            </PressableScale>
          </Reanimated.View>
        );
      })}
    </ScrollView>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    row: { paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: spacing.sm },
    card: {
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      borderRadius: radius.xl,
      overflow: 'hidden',
      backgroundColor: p.surfaceRaised,
    },
    play: {
      position: 'absolute',
      top: spacing.md,
      right: spacing.md,
      width: 32,
      height: 32,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.35)',
    },
    caption: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg, gap: 2 },
    years: { fontSize: 20, fontWeight: '600', letterSpacing: -0.4, color: '#fff' },
    count: { fontSize: fontSize.sm, color: 'rgba(255,255,255,0.8)' },
  });
