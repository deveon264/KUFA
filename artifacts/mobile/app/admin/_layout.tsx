import { Redirect, Stack } from "expo-router";
import React from "react";

import { useColors } from "@/context/ThemeContext";
import { useAuth } from "@/context/AuthContext";

/**
 * Stack layout + access gate for the in-app admin section (Task #239).
 *
 * The server is the source of truth here — every admin endpoint runs
 * `adminMiddleware` which 403s on non-admin tokens — but we still gate
 * the route in the client so:
 *
 *   1. Non-admins who somehow deep-link `/admin` get bounced back to
 *      their tab feed instead of seeing a flash of the (empty / errored)
 *      list while React Query catches up.
 *   2. Logged-out users land on the auth modal first, the same as for
 *      `/edit-profile` and other auth-required routes.
 *
 * `user.isAdmin` is set by the API on every login / `/users/me`
 * response, so by the time `AuthProvider` has finished hydrating we know
 * exactly which branch to take.
 */
export default function AdminStackLayout() {
  const colors = useColors();
  const { user, token, isLoading } = useAuth();

  if (isLoading) {
    // Returning null instead of the stack avoids briefly mounting the
    // children (which would fire admin queries with no token) while
    // AsyncStorage is still rehydrating.
    return null;
  }

  if (!token || !user) {
    return <Redirect href="/auth" />;
  }

  if (!user.isAdmin) {
    // Non-admins go to the home tab, not profile — landing back on
    // profile would re-render the same screen they tapped "Admin"
    // from and feel like the tap silently failed.
    return <Redirect href="/(tabs)" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="shop/[id]" />
    </Stack>
  );
}
