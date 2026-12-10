import { useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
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
import { PressableScale } from './PressableScale';
import { Scrim } from './Scrim';

/**
 * "On this day" at the top of For You: one big card per year, swiped through
 * sideways, each opening that day as a story (app/memory.tsx).
 *
 * Renders nothing when there is nothing to show. A section saying you took no
 * photos on this date in earlier years costs a slab of screen to say nothing.
 */
export function MemoryCarousel({ memories }: { memories: Memory[] }) {
  const { palette } = useSession();
  const router = useRouter();
  const auth = useMediaAuth();
  const { width } = useWindowDimensions();
  const styles = makeStyles(palette);
  const [page, setPage] = useState(0);

  const cardWidth = width - spacing.md * 2;
  const cardHeight = Math.round(cardWidth * 0.95);
  const shown = memories.filter((memory) => memory.assets.length > 0);
  if (shown.length === 0 || !auth) return null;

  const open = (index: number) => {
    setStory(shown, index);
    router.push('/memory');
  };

  return (
    <View>
      <Text style={styles.heading}>On this day</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        // One card at a time, snapping, with the next peeking in from the edge.
        snapToInterval={cardWidth + spacing.sm}
        decelerationRate="fast"
        contentContainerStyle={styles.row}
        onMomentumScrollEnd={(event) =>
          setPage(Math.round(event.nativeEvent.contentOffset.x / (cardWidth + spacing.sm)))
        }
        // The For You screen has its own padding; the row reaches the edges so
        // the next card can peek in.
        style={styles.bleed}
      >
        {shown.map((memory, index) => {
          const cover = memory.assets.find((asset) => asset.type === 'image') ?? memory.assets[0]!;
          const strip = memory.assets.filter((asset) => asset.id !== cover.id).slice(0, 3);
          return (
            <PressableScale
              key={memory.year}
              style={[styles.card, { width: cardWidth, height: cardHeight }]}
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
                  {memory.yearsAgo === 1 ? 'A year ago' : `${memory.yearsAgo} years ago`}
                </Text>
                <Text style={styles.count}>
                  {memory.year} · {memory.assetCount} {memory.assetCount === 1 ? 'photo' : 'photos'}
                </Text>
                {strip.length > 0 && (
                  <View style={styles.strip}>
                    {strip.map((asset) => (
                      <Image
                        key={asset.id}
                        source={mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt)}
                        placeholder={thumbhashSource(asset.thumbhash)}
                        placeholderContentFit="cover"
                        style={styles.stripImage}
                        contentFit="cover"
                        transition={120}
                        cachePolicy="memory-disk"
                      />
                    ))}
                  </View>
                )}
              </View>
            </PressableScale>
          );
        })}
      </ScrollView>

      {shown.length > 1 && (
        <View style={styles.dots}>
          {shown.map((memory, index) => (
            <View key={memory.year} style={[styles.dot, index === page && styles.dotActive]} />
          ))}
        </View>
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    heading: { marginBottom: spacing.sm, fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    bleed: { marginHorizontal: -spacing.md },
    row: { paddingHorizontal: spacing.md, gap: spacing.sm },
    card: { borderRadius: radius.xl, overflow: 'hidden', backgroundColor: p.surfaceRaised },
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
    years: { fontSize: 28, fontWeight: '700', color: '#fff' },
    count: { fontSize: fontSize.sm, color: 'rgba(255,255,255,0.8)' },
    strip: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.sm },
    stripImage: { width: 44, height: 44, borderRadius: radius.sm, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: spacing.sm },
    dot: { width: 6, height: 6, borderRadius: radius.full, backgroundColor: p.borderDefault },
    dotActive: { width: 18, backgroundColor: p.accent },
  });
