import {
  Inter_300Light,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { configureFetch } from "@workspace/api-client-react";

import { ErrorBoundary } from "@/components/ErrorBoundary";
import { getBaseUrl } from "@/lib/imageUrl";
import { NotificationPermissionExplainer } from "@/components/NotificationPermissionExplainer";
import { PushNotificationHandler } from "@/components/PushNotificationHandler";
import { AuthProvider } from "@/context/AuthContext";
import {
  NotificationPermissionProvider,
  useNotificationPermission,
} from "@/context/NotificationPermissionContext";
import { RealtimeProvider } from "@/context/RealtimeContext";
import { ShopProvider } from "@/context/ShopContext";
import { ThemeProvider, useColors } from "@/context/ThemeContext";

SplashScreen.preventAutoHideAsync();

configureFetch({
  baseUrl: getBaseUrl(),
  getAuthToken: () => AsyncStorage.getItem("kufa_token"),
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  },
});

function NotificationExplainerHost() {
  const { explainerVisible, busy, confirmEnable, dismissExplainer } =
    useNotificationPermission();
  return (
    <NotificationPermissionExplainer
      visible={explainerVisible}
      busy={busy}
      onEnable={() => {
        void confirmEnable();
      }}
      onDismiss={() => {
        void dismissExplainer();
      }}
    />
  );
}

function RootLayoutNav() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="listing/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="search" options={{ headerShown: false }} />
      <Stack.Screen name="chat/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="auth" options={{ headerShown: false, presentation: "modal" }} />
      <Stack.Screen name="post" options={{ headerShown: false, presentation: "modal" }} />
      <Stack.Screen name="seller/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="shop" options={{ headerShown: false }} />
      <Stack.Screen name="admin" options={{ headerShown: false }} />
      <Stack.Screen name="shops/index" options={{ headerShown: false }} />
      <Stack.Screen name="shops/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="shop-products/[id]" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_300Light,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <NotificationPermissionProvider>
                <RealtimeProvider>
                  <ShopProvider>
                    <GestureHandlerRootView style={{ flex: 1 }}>
                      <KeyboardProvider>
                        <StatusBar style="light" />
                        <PushNotificationHandler />
                        <RootLayoutNav />
                        <NotificationExplainerHost />
                      </KeyboardProvider>
                    </GestureHandlerRootView>
                  </ShopProvider>
                </RealtimeProvider>
              </NotificationPermissionProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
