import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useQueryClient } from "@tanstack/react-query";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getGetNotificationPreferencesQueryKey,
  useGetNotificationPreferences,
  useUpdateNotificationPreference,
  useUpdateQuietHours,
  type NotificationPreferenceCategory,
  type NotificationPreferencesResponse,
  type QuietHoursConfig,
} from "@workspace/api-client-react";

import { useColors } from "@/context/ThemeContext";
import { useNotificationPermission } from "@/context/NotificationPermissionContext";
import { PUSH_TOKEN_STORAGE_KEY } from "@/lib/pushNotifications";
import { TimePickerModal } from "@/components/TimePickerModal";
import type { ColorPalette } from "@/constants/colors";

function getDeviceTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof tz === "string" && tz.length > 0) return tz;
  } catch {
    // fall through
  }
  return "UTC";
}

function formatMinuteOfDay(minute: number): string {
  const safe = ((Math.floor(minute) % 1440) + 1440) % 1440;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}

export default function NotificationPreferencesScreen() {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  // Optional `?category=<id>` deep-link target. When present (typically from
  // the in-app Notifications screen's "Manage in Settings" link), we scroll
  // to that category card and briefly highlight it so the user can find the
  // toggle they were sent here to manage.
  const params = useLocalSearchParams<{ category?: string | string[] }>();
  const targetCategory = useMemo<string | null>(() => {
    const raw = params.category;
    if (Array.isArray(raw)) return raw[0] ?? null;
    return typeof raw === "string" && raw.length > 0 ? raw : null;
  }, [params.category]);

  const scrollRef = useRef<ScrollView | null>(null);
  // Y position of each row inside the `list` container, plus the y position
  // of the `list` container inside the ScrollView's content. We add the two
  // when scrolling so the row lands near the top of the viewport regardless
  // of how much padding/intro/banner sits above the list.
  const rowYsRef = useRef<Record<string, number>>({});
  const listYRef = useRef(0);
  const [highlightedCategory, setHighlightedCategory] = useState<string | null>(
    null,
  );
  // Don't re-scroll on every render — only the first time we receive a fresh
  // deep-link target while the data is loaded. The flag resets when the
  // target changes so the user can navigate back to a different category.
  const handledTargetRef = useRef<string | null>(null);
  useEffect(() => {
    handledTargetRef.current = null;
  }, [targetCategory]);

  const {
    status: notifStatus,
    promptEnable,
    busy: notifBusy,
  } = useNotificationPermission();

  // Per-device preferences: we read THIS device's push token from
  // AsyncStorage and send it on every GET/PUT. The server uses it to
  // scope preferences to (user, device), so muting "safety_tips" on
  // this phone won't mute it on the user's tablet.
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [tokenChecked, setTokenChecked] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
        if (cancelled) return;
        setPushToken(stored && stored.length > 0 ? stored : null);
      } catch {
        if (!cancelled) setPushToken(null);
      } finally {
        if (!cancelled) setTokenChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-read whenever the OS permission flips, since granting permission
    // is what triggers token registration in NotificationPermissionContext.
  }, [notifStatus]);

  const queryParams = pushToken ? { pushToken } : undefined;

  const {
    data,
    isLoading,
    isError,
    refetch,
  } = useGetNotificationPreferences(queryParams, {
    query: { enabled: tokenChecked },
  });

  // Track which category toggles are currently in flight so we can show a
  // spinner / disable the Switch and avoid double-fires.
  const [pendingCategoryId, setPendingCategoryId] = useState<string | null>(null);

  // Quiet hours: a per-user "do not disturb" window applied to every
  // mutable category across every device. We mirror the server value
  // into local state so the user can edit times before pressing save
  // (and so the toggle can be optimistically flipped).
  const serverQuietHours = data?.quietHours;
  const [quietDraft, setQuietDraft] = useState<QuietHoursConfig | null>(null);
  useEffect(() => {
    if (serverQuietHours) setQuietDraft(serverQuietHours);
  }, [serverQuietHours]);
  const [pickerTarget, setPickerTarget] = useState<"start" | "end" | null>(null);
  const [quietPending, setQuietPending] = useState(false);

  const updateQuietHours = useUpdateQuietHours({
    mutation: {
      onError: () => {
        // Roll back the draft to whatever the server last returned.
        if (serverQuietHours) setQuietDraft(serverQuietHours);
        Alert.alert(
          "Couldn't update quiet hours",
          "Something went wrong. Please try again.",
        );
      },
      onSettled: () => {
        const queryKey = getGetNotificationPreferencesQueryKey(queryParams);
        void queryClient.invalidateQueries({ queryKey });
        setQuietPending(false);
      },
    },
  });

  const persistQuietHours = (next: QuietHoursConfig) => {
    setQuietDraft(next);
    setQuietPending(true);
    updateQuietHours.mutate({
      data: {
        enabled: next.enabled,
        startMinute: next.startMinute,
        endMinute: next.endMinute,
        timezone: next.timezone,
      },
    });
  };

  const onToggleQuietHours = (next: boolean) => {
    if (!quietDraft) return;
    persistQuietHours({
      ...quietDraft,
      enabled: next,
      // Refresh the timezone whenever the user enables it so the window
      // is evaluated against the device's *current* zone (people travel).
      timezone: next ? getDeviceTimezone() : quietDraft.timezone,
    });
  };

  const onPickTime = (minute: number) => {
    if (!quietDraft || !pickerTarget) return;
    const next: QuietHoursConfig = {
      ...quietDraft,
      ...(pickerTarget === "start"
        ? { startMinute: minute }
        : { endMinute: minute }),
      timezone: getDeviceTimezone(),
    };
    setPickerTarget(null);
    persistQuietHours(next);
  };

  const updatePreference = useUpdateNotificationPreference({
    mutation: {
      onMutate: async ({ data: body }) => {
        // Optimistically flip the toggle so the UI feels snappy. Snapshot
        // the previous data for rollback if the request fails.
        const queryKey = getGetNotificationPreferencesQueryKey(queryParams);
        await queryClient.cancelQueries({ queryKey });
        const previous =
          queryClient.getQueryData<NotificationPreferencesResponse>(queryKey);
        if (previous) {
          queryClient.setQueryData<NotificationPreferencesResponse>(queryKey, {
            ...previous,
            categories: previous.categories.map((c) =>
              c.id === body.category ? { ...c, enabled: body.enabled } : c,
            ),
          });
        }
        return { previous };
      },
      onError: (_err, _vars, context) => {
        const queryKey = getGetNotificationPreferencesQueryKey(queryParams);
        if (context?.previous) {
          queryClient.setQueryData(queryKey, context.previous);
        }
        Alert.alert(
          "Couldn't update preference",
          "Something went wrong. Please try again.",
        );
      },
      onSettled: () => {
        const queryKey = getGetNotificationPreferencesQueryKey(queryParams);
        void queryClient.invalidateQueries({ queryKey });
        setPendingCategoryId(null);
      },
    },
  });

  // The server is the source of truth for whether this device is
  // currently registered: a token may exist locally but be stale (e.g.
  // it was unregistered server-side, or assigned to another user).
  const deviceRegistered = data?.deviceRegistered ?? false;

  const onToggle = (category: NotificationPreferenceCategory, next: boolean) => {
    if (!category.mutable) return;
    if (pendingCategoryId) return;
    if (!pushToken || !deviceRegistered) {
      Alert.alert(
        "Notifications not enabled",
        "Turn on notifications first so we know which device to apply this preference to.",
      );
      return;
    }
    setPendingCategoryId(category.id);
    updatePreference.mutate({
      data: { pushToken, category: category.id, enabled: next },
    });
  };

  const osBlocked = notifStatus === "denied";
  const osUndetermined = notifStatus === "undetermined";
  const noDevice = tokenChecked && !isLoading && !deviceRegistered;

  // When a deep-link target arrives and the data has finished loading, give
  // layout one frame to settle (so onLayout has populated `rowYsRef`), then
  // scroll the matching row into view and highlight it briefly. The 2-second
  // highlight is long enough to draw the eye but short enough to fade before
  // the user starts interacting.
  useEffect(() => {
    if (!targetCategory || !data) return;
    if (handledTargetRef.current === targetCategory) return;
    const knownIds = new Set(data.categories.map((c) => c.id));
    if (!knownIds.has(targetCategory)) return;
    handledTargetRef.current = targetCategory;

    const scrollTimer = setTimeout(() => {
      const rowY = rowYsRef.current[targetCategory];
      if (typeof rowY === "number") {
        const target = Math.max(0, listYRef.current + rowY - 12);
        scrollRef.current?.scrollTo({ y: target, animated: true });
      }
      setHighlightedCategory(targetCategory);
    }, 120);

    const clearHighlightTimer = setTimeout(() => {
      setHighlightedCategory((prev) =>
        prev === targetCategory ? null : prev,
      );
    }, 2200);

    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearHighlightTimer);
    };
  }, [targetCategory, data]);

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Feather name="arrow-left" size={22} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Notification preferences</Text>
        <View style={{ width: 36 }} />
      </LinearGradient>

      <ScrollView
        ref={scrollRef}
        style={styles.content}
        contentContainerStyle={{
          paddingBottom: insets.bottom + webBottomInset + 40,
          paddingTop: 16,
        }}
      >
        <Text style={styles.intro}>
          These choices apply to this device. Your phone&apos;s system permission
          still acts as the master switch.
        </Text>

        {osBlocked || osUndetermined ? (
          <View style={styles.osBanner}>
            <View style={styles.osBannerIcon}>
              <Feather name="bell-off" size={18} color={colors.accent} />
            </View>
            <View style={styles.osBannerBody}>
              <Text style={styles.osBannerTitle}>
                {osBlocked
                  ? "Notifications are blocked"
                  : "Notifications are not enabled yet"}
              </Text>
              <Text style={styles.osBannerSubtitle}>
                {osBlocked
                  ? "Your choices below will be remembered, but you won't receive any pushes until you re-enable notifications for KUFA in your phone settings."
                  : "Turn on notifications to start receiving the categories you select below."}
              </Text>
              <Pressable
                style={({ pressed }) => [
                  styles.osBannerBtn,
                  notifBusy && styles.btnDisabled,
                  pressed && !notifBusy && { opacity: 0.85 },
                ]}
                onPress={() => {
                  void promptEnable();
                }}
                disabled={notifBusy}
              >
                {notifBusy ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Text style={styles.osBannerBtnText}>
                    {osBlocked ? "Open system settings" : "Enable notifications"}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        ) : noDevice ? (
          <View style={styles.osBanner}>
            <View style={styles.osBannerIcon}>
              <Feather name="smartphone" size={18} color={colors.accent} />
            </View>
            <View style={styles.osBannerBody}>
              <Text style={styles.osBannerTitle}>This device isn&apos;t registered yet</Text>
              <Text style={styles.osBannerSubtitle}>
                We can&apos;t save per-category preferences on this device until
                push notifications are set up. Toggles below are read-only
                until then.
              </Text>
            </View>
          </View>
        ) : null}

        {isLoading || !tokenChecked ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={colors.accent} />
          </View>
        ) : isError ? (
          <View style={styles.errorWrap}>
            <Text style={styles.errorText}>
              Couldn&apos;t load your preferences.
            </Text>
            <Pressable style={styles.retryBtn} onPress={() => void refetch()}>
              <Text style={styles.retryBtnText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View
              style={styles.list}
              onLayout={(e) => {
                listYRef.current = e.nativeEvent.layout.y;
              }}
            >
              {data?.categories.map((cat) => {
                const isPending = pendingCategoryId === cat.id;
                const switchDisabled =
                  !cat.mutable || isPending || !pushToken || !deviceRegistered;
                const isHighlighted = highlightedCategory === cat.id;
                return (
                  <View
                    key={cat.id}
                    style={[
                      styles.row,
                      isHighlighted && styles.rowHighlighted,
                    ]}
                    onLayout={(e) => {
                      rowYsRef.current[cat.id] = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.rowText}>
                      <Text style={styles.rowTitle}>{cat.label}</Text>
                      <Text style={styles.rowSubtitle}>{cat.description}</Text>
                      {!cat.mutable ? (
                        <Text style={styles.rowLockedHint}>Always on</Text>
                      ) : null}
                    </View>
                    <View style={styles.rowControl}>
                      {isPending ? (
                        <ActivityIndicator
                          size="small"
                          color={colors.accent}
                          style={{ marginRight: 6 }}
                        />
                      ) : null}
                      <Switch
                        value={cat.enabled}
                        onValueChange={(next) => onToggle(cat, next)}
                        disabled={switchDisabled}
                        trackColor={{
                          false: colors.borderLight,
                          true: colors.accent,
                        }}
                        thumbColor={
                          Platform.OS === "android"
                            ? cat.enabled
                              ? colors.white
                              : colors.surface
                            : undefined
                        }
                      />
                    </View>
                  </View>
                );
              })}
            </View>

            <Text style={styles.sectionHeader}>Quiet hours</Text>
            <Text style={styles.sectionSubheader}>
              Pause push notifications during a window each day. You&apos;ll
              still see new messages and updates inside the app — your phone
              just won&apos;t buzz.
            </Text>

            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Enable quiet hours</Text>
                <Text style={styles.rowSubtitle}>
                  {quietDraft?.enabled
                    ? `Silenced from ${formatMinuteOfDay(
                        quietDraft.startMinute,
                      )} to ${formatMinuteOfDay(quietDraft.endMinute)} (${
                        quietDraft.timezone
                      })`
                    : "Off — pushes can arrive at any hour"}
                </Text>
              </View>
              <View style={styles.rowControl}>
                {quietPending ? (
                  <ActivityIndicator
                    size="small"
                    color={colors.accent}
                    style={{ marginRight: 6 }}
                  />
                ) : null}
                <Switch
                  value={quietDraft?.enabled ?? false}
                  onValueChange={onToggleQuietHours}
                  disabled={!quietDraft || quietPending}
                  trackColor={{
                    false: colors.borderLight,
                    true: colors.accent,
                  }}
                  thumbColor={
                    Platform.OS === "android"
                      ? quietDraft?.enabled
                        ? colors.white
                        : colors.surface
                      : undefined
                  }
                />
              </View>
            </View>

            <View style={styles.timeRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.timeBtn,
                  (!quietDraft?.enabled || quietPending) && styles.timeBtnDisabled,
                  pressed && quietDraft?.enabled && !quietPending && {
                    opacity: 0.85,
                  },
                ]}
                disabled={!quietDraft?.enabled || quietPending}
                onPress={() => setPickerTarget("start")}
              >
                <Text style={styles.timeBtnLabel}>Start</Text>
                <Text style={styles.timeBtnValue}>
                  {formatMinuteOfDay(quietDraft?.startMinute ?? 22 * 60)}
                </Text>
              </Pressable>
              <View style={styles.timeArrow}>
                <Feather
                  name="arrow-right"
                  size={16}
                  color={
                    quietDraft?.enabled ? colors.textSecondary : colors.textMuted
                  }
                />
              </View>
              <Pressable
                style={({ pressed }) => [
                  styles.timeBtn,
                  (!quietDraft?.enabled || quietPending) && styles.timeBtnDisabled,
                  pressed && quietDraft?.enabled && !quietPending && {
                    opacity: 0.85,
                  },
                ]}
                disabled={!quietDraft?.enabled || quietPending}
                onPress={() => setPickerTarget("end")}
              >
                <Text style={styles.timeBtnLabel}>End</Text>
                <Text style={styles.timeBtnValue}>
                  {formatMinuteOfDay(quietDraft?.endMinute ?? 7 * 60)}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.tzHint}>
              Times use your device&apos;s timezone ({getDeviceTimezone()}).
              Account &amp; security alerts always go through.
            </Text>
          </>
        )}
      </ScrollView>

      <TimePickerModal
        visible={pickerTarget !== null}
        title={pickerTarget === "start" ? "Quiet hours start" : "Quiet hours end"}
        initialMinute={
          pickerTarget === "start"
            ? quietDraft?.startMinute ?? 22 * 60
            : quietDraft?.endMinute ?? 7 * 60
        }
        onCancel={() => setPickerTarget(null)}
        onConfirm={onPickTime}
      />
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 10,
    },
    backButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: "rgba(255,255,255,0.2)",
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitle: {
      fontSize: 18,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
      flex: 1,
      textAlign: "center",
      marginHorizontal: 8,
    },
    content: {
      flex: 1,
      paddingHorizontal: 20,
    },
    intro: {
      fontSize: 13,
      color: c.textSecondary,
      lineHeight: 18,
      marginBottom: 16,
      fontFamily: "Inter_400Regular",
    },
    osBanner: {
      flexDirection: "row",
      gap: 12,
      backgroundColor: c.accentMuted,
      borderRadius: 14,
      padding: 14,
      marginBottom: 18,
    },
    osBannerIcon: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: c.background,
      alignItems: "center",
      justifyContent: "center",
    },
    osBannerBody: {
      flex: 1,
    },
    osBannerTitle: {
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      marginBottom: 4,
    },
    osBannerSubtitle: {
      fontSize: 12,
      color: c.textSecondary,
      lineHeight: 17,
      marginBottom: 10,
      fontFamily: "Inter_400Regular",
    },
    osBannerBtn: {
      alignSelf: "flex-start",
      backgroundColor: c.accent,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 8,
    },
    osBannerBtnText: {
      color: c.white,
      fontSize: 13,
      fontFamily: "Inter_600SemiBold",
    },
    btnDisabled: {
      opacity: 0.6,
    },
    list: {
      gap: 1,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: c.card,
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingVertical: 14,
      marginBottom: 10,
      borderWidth: 2,
      borderColor: "transparent",
    },
    rowHighlighted: {
      borderColor: c.accent,
      backgroundColor: c.accentMuted,
    },
    rowText: {
      flex: 1,
      paddingRight: 12,
    },
    rowTitle: {
      fontSize: 15,
      fontFamily: "Inter_500Medium",
      color: c.text,
      marginBottom: 4,
    },
    rowSubtitle: {
      fontSize: 12,
      color: c.textMuted,
      lineHeight: 17,
      fontFamily: "Inter_400Regular",
    },
    rowLockedHint: {
      fontSize: 11,
      color: c.accent,
      fontFamily: "Inter_500Medium",
      marginTop: 4,
    },
    sectionHeader: {
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      marginTop: 18,
      marginBottom: 4,
    },
    sectionSubheader: {
      fontSize: 12,
      color: c.textSecondary,
      lineHeight: 17,
      marginBottom: 12,
      fontFamily: "Inter_400Regular",
    },
    timeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 8,
    },
    timeBtn: {
      flex: 1,
      backgroundColor: c.card,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      alignItems: "flex-start",
    },
    timeBtnDisabled: {
      opacity: 0.5,
    },
    timeBtnLabel: {
      fontSize: 11,
      color: c.textMuted,
      fontFamily: "Inter_500Medium",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    timeBtnValue: {
      fontSize: 20,
      color: c.text,
      fontFamily: "Inter_600SemiBold",
    },
    timeArrow: {
      width: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    tzHint: {
      fontSize: 11,
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
      marginTop: 4,
      lineHeight: 16,
    },
    rowControl: {
      flexDirection: "row",
      alignItems: "center",
    },
    loadingWrap: {
      paddingVertical: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    errorWrap: {
      paddingVertical: 30,
      alignItems: "center",
    },
    errorText: {
      color: c.textSecondary,
      fontSize: 14,
      marginBottom: 10,
      fontFamily: "Inter_400Regular",
    },
    retryBtn: {
      backgroundColor: c.accent,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 8,
    },
    retryBtnText: {
      color: c.white,
      fontSize: 13,
      fontFamily: "Inter_600SemiBold",
    },
  });
