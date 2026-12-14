import '../global.css';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import AppTabs from '@/components/app-tabs';
import { pullRemoteConfig } from '@/services/config-sync';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
  const colorScheme = useColorScheme();

  // Ẩn splash ngay khi giao diện sẵn sàng
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // Kéo cài đặt (key Gemini, model, trình độ) từ tab "Cấu hình" khi mở app; lỗi mạng thì dùng bản trên máy
  useEffect(() => {
    pullRemoteConfig().catch(() => {});
  }, []);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AppTabs />
    </ThemeProvider>
  );
}
