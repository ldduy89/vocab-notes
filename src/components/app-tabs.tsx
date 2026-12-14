import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors } from '@/constants/theme';

// Chiều cao phần nội dung của thanh tab (không tính vùng điều hướng hệ thống)
const TAB_CONTENT_HEIGHT = 52;

export default function AppTabs() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'dark' ? 'dark' : 'light'];
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopWidth: 0,
          height: TAB_CONTENT_HEIGHT + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 4,
        },
        tabBarLabelStyle: { fontSize: 11, marginTop: 0 },
        tabBarIconStyle: { marginTop: 0 },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Ghi chú',
          tabBarIcon: ({ color, size }) => <Ionicons name="document-text-outline" size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="words"
        options={{
          title: 'Từ vựng',
          tabBarIcon: ({ color, size }) => <Ionicons name="book-outline" size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Cài đặt',
          tabBarIcon: ({ color, size }) => <Ionicons name="settings-outline" size={size - 2} color={color} />,
        }}
      />
    </Tabs>
  );
}
