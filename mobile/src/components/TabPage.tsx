import { useCallback, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { easeOut } from '../lib/motion';

/** The tab last looked at: coming back to it from a photo or an album is not a move between tabs. */
let lastTab = 0;

/** A tab's page, easing in from the side of the dock it was reached from. */
export function TabPage({ index, children }: { index: number; children: ReactNode }) {
  const away = useSharedValue(0);
  useFocusEffect(
    useCallback(() => {
      if (lastTab !== index) {
        away.value = index > lastTab ? 1 : -1;
        away.value = withTiming(0, { duration: 300, easing: easeOut });
        lastTab = index;
      }
    }, [index, away]),
  );
  const style = useAnimatedStyle(() => ({
    opacity: 1 - Math.abs(away.value),
    transform: [{ translateX: away.value * 36 }],
  }));
  return <Reanimated.View style={[styles.fill, style]}>{children}</Reanimated.View>;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
