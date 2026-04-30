import React, { useCallback, useEffect, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  Pressable,
  ScrollView,
  Platform,
  Alert,
  ActivityIndicator,
  Modal,
  Switch,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import {
  useUpdateMyEmail,
  useUpdateMyPassword,
  useDeleteMyAccount,
} from "@workspace/api-client-react";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useNotificationPermission } from "@/context/NotificationPermissionContext";

// Local API base for the push-preferences endpoints (which don't yet have a
// generated React Query hook). Mirrors the URL shape used by `lib/wsUrl.ts`.
const API_BASE: string = (() => {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) return `https://${domain}/api`;
  if (Platform.OS === "web" && typeof window !== "undefined") {
    return `${window.location.origin}/api`;
  }
  return "/api";
})();

function PasswordInput({
  value,
  onChangeText,
  placeholder,
  style,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  style?: any;
}) {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const [show, setShow] = useState(false);
  return (
    <View style={[styles.passwordRow, style]}>
      <TextInput
        style={styles.passwordInput}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder ?? "Enter password"}
        placeholderTextColor={colors.textMuted}
        secureTextEntry={!show}
        autoCapitalize="none"
      />
      <Pressable onPress={() => setShow((s) => !s)} style={styles.eyeBtn}>
        <Feather name={show ? "eye-off" : "eye"} size={18} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}

export default function SettingsScreen() {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user, token, logout, refreshProfile } = useAuth();
  const {
    status: notifStatus,
    promptEnable: promptNotifEnable,
    busy: notifBusy,
  } = useNotificationPermission();

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const [showEmailModal, setShowEmailModal] = useState(false);
  const [newEmail, setNewEmail] = useState(user?.email || "");
  const [emailPassword, setEmailPassword] = useState("");
  const updateEmailMutation = useUpdateMyEmail();
  const emailLoading = updateEmailMutation.isPending;

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const updatePasswordMutation = useUpdateMyPassword();
  const passwordLoading = updatePasswordMutation.isPending;

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const deleteAccountMutation = useDeleteMyAccount();
  const deleteLoading = deleteAccountMutation.isPending;

  const handleChangeEmail = async () => {
    if (!newEmail.trim()) {
      Alert.alert("Error", "Please enter a new email address");
      return;
    }
    if (!emailPassword.trim()) {
      Alert.alert("Error", "Please enter your current password");
      return;
    }

    try {
      await updateEmailMutation.mutateAsync({
        data: { email: newEmail.trim(), password: emailPassword },
      });
      Alert.alert("Success", "Your email has been updated");
      setShowEmailModal(false);
      setEmailPassword("");
      await refreshProfile();
    } catch (e: any) {
      Alert.alert("Error", e?.data?.error || e?.message || "Failed to update email");
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword.trim() || !newPassword.trim() || !confirmPassword.trim()) {
      Alert.alert("Error", "Please fill in all fields");
      return;
    }
    if (newPassword.length < 6) {
      Alert.alert("Error", "New password must be at least 6 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert("Error", "New passwords do not match");
      return;
    }

    try {
      await updatePasswordMutation.mutateAsync({
        data: { currentPassword, newPassword },
      });
      Alert.alert("Success", "Your password has been updated");
      setShowPasswordModal(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (e: any) {
      Alert.alert("Error", e?.data?.error || e?.message || "Failed to update password");
    }
  };

  const handleDeleteAccount = () => {
    setShowDeleteConfirm(true);
  };

  const handleConfirmDelete = async () => {
    if (!deletePassword.trim()) {
      Alert.alert("Error", "Please enter your password to confirm deletion");
      return;
    }

    try {
      await deleteAccountMutation.mutateAsync({
        data: { password: deletePassword },
      });
      setShowDeleteConfirm(false);
      setShowDeleteModal(false);
      setDeletePassword("");
      Alert.alert(
        "Account Deletion Initiated",
        "Your account will be permanently deleted in 90 days. If you log back in before then, the deletion will be cancelled.",
        [
          {
            text: "OK",
            onPress: () => {
              logout();
              router.replace("/(tabs)");
            },
          },
        ]
      );
    } catch (e: any) {
      Alert.alert("Error", e?.data?.error || e?.message || "Failed to delete account");
    }
  };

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
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={{ width: 36 }} />
      </LinearGradient>

      <ScrollView
        style={styles.content}
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 40 }}
      >
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Account</Text>

          <Pressable
            style={[styles.menuItem, { marginBottom: 1 }]}
            onPress={() => {
              setNewEmail(user?.email || "");
              setEmailPassword("");
              setShowEmailModal(true);
            }}
          >
            <View style={styles.menuLeft}>
              <Feather name="mail" size={20} color={colors.accent} />
              <View style={styles.menuTextWrap}>
                <Text style={styles.menuText}>Change Email</Text>
                <Text style={styles.menuSubtext}>{user?.email}</Text>
              </View>
            </View>
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>

          <Pressable
            style={styles.menuItem}
            onPress={() => {
              setCurrentPassword("");
              setNewPassword("");
              setConfirmPassword("");
              setShowPasswordModal(true);
            }}
          >
            <View style={styles.menuLeft}>
              <Feather name="lock" size={20} color={colors.accent} />
              <View style={styles.menuTextWrap}>
                <Text style={styles.menuText}>Change Password</Text>
                <Text style={styles.menuSubtext}>Update your account password</Text>
              </View>
            </View>
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>

          <Pressable
            style={styles.menuItem}
            onPress={() => router.push({ pathname: "/auth", params: { mode: "forgot" } })}
          >
            <View style={styles.menuLeft}>
              <Feather name="key" size={20} color={colors.accent} />
              <View style={styles.menuTextWrap}>
                <Text style={styles.menuText}>Forgot Password?</Text>
                <Text style={styles.menuSubtext}>Reset your password using your email</Text>
              </View>
            </View>
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>
        </View>

        {notifStatus && notifStatus !== "unsupported" ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Notifications</Text>

            {notifStatus === "granted" ? (
              <View style={[styles.menuItem, styles.notifGrantedRow, { marginBottom: 1 }]}>
                <View style={styles.menuLeft}>
                  <Feather name="bell" size={20} color={colors.accent} />
                  <View style={styles.menuTextWrap}>
                    <Text style={styles.menuText}>Notifications enabled</Text>
                    <Text style={styles.menuSubtext}>
                      You&apos;ll be alerted about messages and activity on your listings.
                    </Text>
                  </View>
                </View>
                <Feather name="check-circle" size={20} color={colors.accent} />
              </View>
            ) : (
              <View style={[styles.notifBanner, { marginBottom: 1 }]}>
                <View style={styles.notifBannerIcon}>
                  <Feather name="bell-off" size={20} color={colors.accent} />
                </View>
                <View style={styles.notifBannerText}>
                  <Text style={styles.notifBannerTitle}>
                    {notifStatus === "denied"
                      ? "Notifications are turned off"
                      : "Turn on notifications"}
                  </Text>
                  <Text style={styles.notifBannerSubtitle}>
                    {notifStatus === "denied"
                      ? "Open system settings to allow KUFA to send you alerts about messages and listings."
                      : "Get notified when buyers message you and when there's activity on your listings."}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [
                      styles.notifBannerBtn,
                      notifBusy && styles.btnDisabled,
                      pressed && !notifBusy && { opacity: 0.85 },
                    ]}
                    onPress={() => {
                      void promptNotifEnable();
                    }}
                    disabled={notifBusy}
                  >
                    {notifBusy ? (
                      <ActivityIndicator size="small" color={colors.white} />
                    ) : (
                      <Text style={styles.notifBannerBtnText}>
                        {notifStatus === "denied"
                          ? "Open system settings"
                          : "Enable notifications"}
                      </Text>
                    )}
                  </Pressable>
                </View>
              </View>
            )}

            <Pressable
              style={styles.menuItem}
              onPress={() => router.push("/notification-preferences")}
            >
              <View style={styles.menuLeft}>
                <Feather name="sliders" size={20} color={colors.accent} />
                <View style={styles.menuTextWrap}>
                  <Text style={styles.menuText}>Notification preferences</Text>
                  <Text style={styles.menuSubtext}>
                    Choose which categories of pushes you want to receive
                  </Text>
                </View>
              </View>
              <Feather name="chevron-right" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Danger Zone</Text>

          <Pressable
            style={styles.menuItem}
            onPress={() => {
              setDeletePassword("");
              setShowDeleteModal(true);
            }}
          >
            <View style={styles.menuLeft}>
              <Feather name="trash-2" size={20} color="#EF4444" />
              <View style={styles.menuTextWrap}>
                <Text style={[styles.menuText, { color: "#EF4444" }]}>Delete Account</Text>
                <Text style={styles.menuSubtext}>Permanently delete your account and data</Text>
              </View>
            </View>
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>
        </View>
      </ScrollView>

      <Modal
        visible={showEmailModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowEmailModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Change Email</Text>
            <Text style={styles.modalDesc}>
              Enter your new email address and current password to confirm.
            </Text>

            <Text style={styles.inputLabel}>New Email</Text>
            <TextInput
              style={styles.input}
              value={newEmail}
              onChangeText={setNewEmail}
              placeholder="Enter new email"
              placeholderTextColor={colors.textMuted}
              keyboardType="email-address"
              autoCapitalize="none"
            />

            <Text style={styles.inputLabel}>Current Password</Text>
            <PasswordInput
              value={emailPassword}
              onChangeText={setEmailPassword}
              placeholder="Enter your password"
              style={{ marginBottom: 14 }}
            />

            <View style={styles.modalButtons}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setShowEmailModal(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.confirmBtn, emailLoading && styles.btnDisabled]}
                onPress={handleChangeEmail}
                disabled={emailLoading}
              >
                {emailLoading ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Text style={styles.confirmBtnText}>Update Email</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showPasswordModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPasswordModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Change Password</Text>
            <Text style={styles.modalDesc}>
              Enter your current password and choose a new one.
            </Text>

            <Text style={styles.inputLabel}>Current Password</Text>
            <PasswordInput
              value={currentPassword}
              onChangeText={setCurrentPassword}
              placeholder="Enter current password"
              style={{ marginBottom: 14 }}
            />

            <Text style={styles.inputLabel}>New Password</Text>
            <PasswordInput
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder="Min. 6 characters"
              style={{ marginBottom: 14 }}
            />

            <Text style={styles.inputLabel}>Confirm New Password</Text>
            <PasswordInput
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Repeat new password"
              style={{ marginBottom: 14 }}
            />

            <View style={styles.modalButtons}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setShowPasswordModal(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.confirmBtn, passwordLoading && styles.btnDisabled]}
                onPress={handleChangePassword}
                disabled={passwordLoading}
              >
                {passwordLoading ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Text style={styles.confirmBtnText}>Update Password</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showDeleteModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowDeleteModal(false);
          setShowDeleteConfirm(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            {!showDeleteConfirm ? (
              <>
                <View style={styles.deleteWarningIcon}>
                  <Feather name="alert-triangle" size={32} color="#EF4444" />
                </View>
                <Text style={[styles.modalTitle, { color: "#EF4444" }]}>Delete Account?</Text>
                <Text style={styles.modalDesc}>
                  Are you sure you want to delete your KUFA account? This will:
                </Text>
                <View style={styles.deleteInfoList}>
                  <Text style={styles.deleteInfoItem}>
                    {"\u2022"} Hide your profile and listings from other users
                  </Text>
                  <Text style={styles.deleteInfoItem}>
                    {"\u2022"} You have 90 days to cancel by logging back in
                  </Text>
                  <Text style={styles.deleteInfoItem}>
                    {"\u2022"} After 90 days, your account is permanently deleted
                  </Text>
                </View>

                <View style={styles.modalButtons}>
                  <Pressable
                    style={styles.cancelBtn}
                    onPress={() => setShowDeleteModal(false)}
                  >
                    <Text style={styles.cancelBtnText}>Keep Account</Text>
                  </Pressable>
                  <Pressable
                    style={styles.deleteBtn}
                    onPress={handleDeleteAccount}
                  >
                    <Text style={styles.deleteBtnText}>Continue</Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <Text style={[styles.modalTitle, { color: "#EF4444" }]}>Confirm Deletion</Text>
                <Text style={styles.modalDesc}>
                  Enter your password to confirm account deletion.
                </Text>

                <Text style={styles.inputLabel}>Password</Text>
                <PasswordInput
                  value={deletePassword}
                  onChangeText={setDeletePassword}
                  placeholder="Enter your password"
                  style={{ marginBottom: 14 }}
                />

                <View style={styles.modalButtons}>
                  <Pressable
                    style={styles.cancelBtn}
                    onPress={() => {
                      setShowDeleteConfirm(false);
                      setShowDeleteModal(false);
                    }}
                  >
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.deleteBtn, deleteLoading && styles.btnDisabled]}
                    onPress={handleConfirmDelete}
                    disabled={deleteLoading}
                  >
                    {deleteLoading ? (
                      <ActivityIndicator size="small" color={colors.white} />
                    ) : (
                      <Text style={styles.deleteBtnText}>Delete My Account</Text>
                    )}
                  </Pressable>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (c: ColorPalette) => StyleSheet.create({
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
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  section: {
    marginBottom: 28,
    gap: 1,
  },
  sectionTitle: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: c.textMuted,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  sectionHint: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    lineHeight: 17,
    marginTop: -4,
    marginBottom: 12,
  },
  toggleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: c.card,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 14,
  },
  menuLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    flex: 1,
  },
  menuTextWrap: {
    flex: 1,
  },
  menuText: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
    color: c.text,
  },
  menuSubtext: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    marginTop: 2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  modalCard: {
    backgroundColor: c.background,
    borderRadius: 20,
    padding: 24,
    width: "100%",
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.text,
    textAlign: "center",
    marginBottom: 8,
  },
  modalDesc: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "center",
    marginBottom: 20,
    lineHeight: 20,
  },
  inputLabel: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.text,
    marginBottom: 6,
  },
  input: {
    backgroundColor: c.card,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: c.border,
  },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: c.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 14,
  },
  passwordInput: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  eyeBtn: {
    paddingLeft: 10,
    paddingVertical: 12,
  },
  modalButtons: {
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.card,
    alignItems: "center",
  },
  cancelBtnText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  confirmBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.accent,
    alignItems: "center",
  },
  confirmBtnText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  deleteBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: "#EF4444",
    alignItems: "center",
  },
  deleteBtnText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  deleteWarningIcon: {
    alignSelf: "center",
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(239,68,68,0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  deleteInfoList: {
    alignSelf: "stretch",
    marginBottom: 16,
    gap: 8,
  },
  deleteInfoItem: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    lineHeight: 18,
    paddingLeft: 8,
  },
  notifGrantedRow: {
    paddingVertical: 14,
  },
  notifBanner: {
    flexDirection: "row",
    backgroundColor: c.accentMuted,
    borderRadius: 14,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  notifBannerIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.background,
    alignItems: "center",
    justifyContent: "center",
  },
  notifBannerText: {
    flex: 1,
  },
  notifBannerTitle: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
    marginBottom: 4,
  },
  notifBannerSubtitle: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    lineHeight: 17,
    marginBottom: 12,
  },
  notifBannerBtn: {
    backgroundColor: c.accent,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignSelf: "flex-start",
    minHeight: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  notifBannerBtnText: {
    color: c.white,
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
  },
});
