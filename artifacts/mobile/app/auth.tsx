import React, { useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  Pressable,
  ScrollView,
  Platform,
  ActivityIndicator,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { NAMIBIAN_CITIES } from "@/constants/categories";
import { API_BASE } from "@/constants/api";

type Mode = "login" | "register" | "forgot" | "reset";

export default function AuthScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const insets = useSafeAreaInsets();
  const { login, register } = useAuth();

  const [mode, setMode] = useState<Mode>(
    params.mode === "register" ? "register" : params.mode === "forgot" ? "forgot" : "login"
  );

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [resetCode, setResetCode] = useState("");
  const [resetCodeInput, setResetCodeInput] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState("");

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const handleSubmit = async () => {
    setError("");

    if (!email || !password) {
      setError("Please fill in all required fields");
      return;
    }

    if (mode === "register" && (!name || !phone)) {
      setError("Please fill in all required fields");
      return;
    }

    setLoading(true);
    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        await register({ name, email, password, phone, city: city || undefined });
      }
      router.back();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setError("");
    if (!email.trim()) {
      setError("Please enter your email address");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to request reset code");
        return;
      }
      setResetEmail(email.trim());
      setResetCode(data.code ?? "");
      setMode("reset");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    setError("");
    if (!resetCodeInput.trim() || !newPassword.trim()) {
      setError("Please fill in all fields");
      return;
    }
    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resetEmail, code: resetCodeInput.trim(), newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Reset failed");
        return;
      }
      Alert.alert("Password Reset", "Your password has been reset successfully. Please sign in.", [
        { text: "Sign In", onPress: () => { setMode("login"); setEmail(resetEmail); setPassword(""); setResetCodeInput(""); setNewPassword(""); setResetCode(""); } },
      ]);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (next: Mode) => {
    setError("");
    setMode(next);
  };

  return (
    <View style={styles.container}>
      <Pressable
        style={[styles.closeButton, { top: insets.top + webTopInset + 8 }]}
        onPress={() => router.back()}
      >
        <Feather name="x" size={24} color={Colors.dark.text} />
      </Pressable>

      <KeyboardAwareScrollView
        bottomOffset={30}
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + webTopInset + 60,
            paddingBottom: insets.bottom + webBottomInset + 30,
          },
        ]}
      >
        <View style={styles.logoSection}>
          <Image
            source={require("@/assets/images/icon.png")}
            style={styles.logo}
            contentFit="contain"
          />
          <Text style={styles.appTitle}>KUFA</Text>
          <Text style={styles.subtitle}>
            {mode === "login" ? "Welcome back" : mode === "register" ? "Create your account" : mode === "forgot" ? "Reset your password" : "Enter your reset code"}
          </Text>
        </View>

        {error ? (
          <View style={styles.errorContainer}>
            <Feather name="alert-circle" size={16} color={Colors.dark.error} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {(mode === "login" || mode === "register") && (
          <View style={styles.form}>
            {mode === "register" && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Full Name</Text>
                <View style={styles.inputContainer}>
                  <Feather name="user" size={18} color={Colors.dark.textMuted} />
                  <TextInput
                    style={styles.input}
                    value={name}
                    onChangeText={setName}
                    placeholder="Your name"
                    placeholderTextColor={Colors.dark.textMuted}
                    autoCapitalize="words"
                  />
                </View>
              </View>
            )}

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Email</Text>
              <View style={styles.inputContainer}>
                <Feather name="mail" size={18} color={Colors.dark.textMuted} />
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={Colors.dark.textMuted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Password</Text>
              <View style={styles.inputContainer}>
                <Feather name="lock" size={18} color={Colors.dark.textMuted} />
                <TextInput
                  style={styles.input}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Min. 6 characters"
                  placeholderTextColor={Colors.dark.textMuted}
                  secureTextEntry={!showPassword}
                />
                <Pressable onPress={() => setShowPassword(!showPassword)}>
                  <Feather
                    name={showPassword ? "eye-off" : "eye"}
                    size={18}
                    color={Colors.dark.textMuted}
                  />
                </Pressable>
              </View>
            </View>

            {mode === "login" && (
              <Pressable onPress={() => switchMode("forgot")} style={styles.forgotLink}>
                <Text style={styles.forgotLinkText}>Forgot password?</Text>
              </Pressable>
            )}

            {mode === "register" && (
              <>
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Phone Number</Text>
                  <View style={styles.inputContainer}>
                    <Feather name="phone" size={18} color={Colors.dark.textMuted} />
                    <TextInput
                      style={styles.input}
                      value={phone}
                      onChangeText={setPhone}
                      placeholder="+264 81 234 5678"
                      placeholderTextColor={Colors.dark.textMuted}
                      keyboardType="phone-pad"
                    />
                  </View>
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>City (Optional)</Text>
                  <View style={styles.inputContainer}>
                    <Feather name="map-pin" size={18} color={Colors.dark.textMuted} />
                    <TextInput
                      style={styles.input}
                      value={city}
                      onChangeText={setCity}
                      placeholder="e.g. Windhoek"
                      placeholderTextColor={Colors.dark.textMuted}
                    />
                  </View>
                </View>
              </>
            )}

            <Pressable
              style={[styles.submitButton, loading && styles.submitDisabled]}
              onPress={handleSubmit}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={Colors.dark.background} />
              ) : (
                <Text style={styles.submitText}>
                  {mode === "login" ? "Sign In" : "Create Account"}
                </Text>
              )}
            </Pressable>

            <Pressable onPress={() => switchMode(mode === "login" ? "register" : "login")}>
              <Text style={styles.switchText}>
                {mode === "login" ? "Don't have an account? " : "Already have an account? "}
                <Text style={styles.switchLink}>
                  {mode === "login" ? "Register" : "Sign In"}
                </Text>
              </Text>
            </Pressable>
          </View>
        )}

        {mode === "forgot" && (
          <View style={styles.form}>
            <Text style={styles.forgotDesc}>
              Enter your email address and we'll generate a reset code for you.
            </Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Email Address</Text>
              <View style={styles.inputContainer}>
                <Feather name="mail" size={18} color={Colors.dark.textMuted} />
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={Colors.dark.textMuted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            </View>

            <Pressable
              style={[styles.submitButton, loading && styles.submitDisabled]}
              onPress={handleForgotPassword}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={Colors.dark.background} />
              ) : (
                <Text style={styles.submitText}>Get Reset Code</Text>
              )}
            </Pressable>

            <Pressable onPress={() => switchMode("login")}>
              <Text style={styles.switchText}>
                <Text style={styles.switchLink}>Back to Sign In</Text>
              </Text>
            </Pressable>
          </View>
        )}

        {mode === "reset" && (
          <View style={styles.form}>
            {resetCode ? (
              <View style={styles.codeDisplayBox}>
                <Feather name="key" size={18} color={Colors.dark.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.codeDisplayLabel}>Your reset code</Text>
                  <Text style={styles.codeDisplayValue}>{resetCode}</Text>
                  <Text style={styles.codeDisplayNote}>Valid for 15 minutes</Text>
                </View>
              </View>
            ) : null}

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Reset Code</Text>
              <View style={styles.inputContainer}>
                <Feather name="hash" size={18} color={Colors.dark.textMuted} />
                <TextInput
                  style={styles.input}
                  value={resetCodeInput}
                  onChangeText={setResetCodeInput}
                  placeholder="6-digit code"
                  placeholderTextColor={Colors.dark.textMuted}
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>New Password</Text>
              <View style={styles.inputContainer}>
                <Feather name="lock" size={18} color={Colors.dark.textMuted} />
                <TextInput
                  style={styles.input}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="Min. 6 characters"
                  placeholderTextColor={Colors.dark.textMuted}
                  secureTextEntry={!showNewPassword}
                />
                <Pressable onPress={() => setShowNewPassword(!showNewPassword)}>
                  <Feather
                    name={showNewPassword ? "eye-off" : "eye"}
                    size={18}
                    color={Colors.dark.textMuted}
                  />
                </Pressable>
              </View>
            </View>

            <Pressable
              style={[styles.submitButton, loading && styles.submitDisabled]}
              onPress={handleResetPassword}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={Colors.dark.background} />
              ) : (
                <Text style={styles.submitText}>Reset Password</Text>
              )}
            </Pressable>

            <Pressable onPress={() => switchMode("forgot")}>
              <Text style={styles.switchText}>
                <Text style={styles.switchLink}>Request a new code</Text>
              </Text>
            </Pressable>
          </View>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  closeButton: {
    position: "absolute",
    right: 16,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#F0F0F0",
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 24,
  },
  logoSection: {
    alignItems: "center",
    marginBottom: 32,
    gap: 8,
  },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 18,
  },
  appTitle: {
    fontSize: 28,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.primary,
    letterSpacing: 2,
  },
  subtitle: {
    fontSize: 16,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textSecondary,
  },
  errorContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(239,68,68,0.1)",
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.error,
    flex: 1,
  },
  form: {
    gap: 16,
  },
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.dark.white,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 50,
    gap: 10,
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
    height: "100%",
  },
  forgotLink: {
    alignSelf: "flex-end",
    marginTop: -8,
  },
  forgotLinkText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.accent,
  },
  forgotDesc: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textSecondary,
    lineHeight: 20,
    marginBottom: 4,
  },
  codeDisplayBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    backgroundColor: Colors.dark.surface,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.dark.accent,
  },
  codeDisplayLabel: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  codeDisplayValue: {
    fontSize: 28,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.accent,
    letterSpacing: 4,
    marginVertical: 2,
  },
  codeDisplayNote: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  submitButton: {
    backgroundColor: Colors.dark.primary,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 8,
  },
  submitDisabled: {
    opacity: 0.7,
  },
  submitText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.background,
  },
  switchText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textSecondary,
    textAlign: "center",
    marginTop: 8,
  },
  switchLink: {
    color: Colors.dark.primary,
    fontFamily: "Inter_600SemiBold",
  },
});
