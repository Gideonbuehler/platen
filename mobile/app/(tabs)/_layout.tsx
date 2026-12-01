import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { AccountButton } from '../../src/components/AccountButton';
import { GlassTabBar } from '../../src/components/GlassTabBar';
import { useSession } from '../../src/lib/session';

/**
 * Bottom tabs.
 *
 * Photos, Search, Albums and For You. Backup and Settings sit behind the
 * picture at the top of Photos rather than taking a slot of their own: they
 * are things you configure once, not places you go, and the picture's badge
 * shows whether the phone is backed up from the screen you are on anyway.
 *
 * The bar itself is GlassTabBar: floating above the gesture handle, over the
 * content, so each tab pads its own bottom with useTabBarSpace().
 */
export default function TabsLayout() {
  const { palette } = useSession();

  return (
    <Tabs
      tabBar={(props) => <GlassTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: palette.surfaceBase },
        headerTintColor: palette.textPrimary,
        headerTitleStyle: { fontWeight: '600' },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: palette.surfaceBase },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Photos',
          headerRight: () => <AccountButton />,
          tabBarIcon: ({ color, size }) => <Ionicons name="images-outline" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: 'Search',
          tabBarIcon: ({ color, size }) => <Ionicons name="search-outline" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="albums"
        options={{
          title: 'Albums',
          tabBarIcon: ({ color, size }) => <Ionicons name="albums-outline" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="for-you"
        options={{
          title: 'For You',
          tabBarIcon: ({ color, size }) => <Ionicons name="sparkles-outline" size={size} color={color} />,
        }}
      />
    </Tabs>
  );
}
