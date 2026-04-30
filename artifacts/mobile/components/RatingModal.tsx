import React, { useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  Modal,
  Pressable,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";

interface RatingModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmitted: () => void;
  conversationId: number;
  sellerName: string;
}

export function RatingModal({ visible, onClose, onSubmitted, conversationId, sellerName }: RatingModalProps) {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const { token } = useAuth();
  const [rating, setRating] = useState(0);
  const [hoveredRating, setHoveredRating] = useState(0);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);

  const activeRating = hoveredRating || rating;

  const STAR_LABELS = ["", "Poor", "Fair", "Good", "Very Good", "Excellent"];

  const handleSubmit = async () => {
    if (rating === 0) {
      Alert.alert("Rating required", "Please select a star rating before submitting");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/reviews`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ conversationId, rating, comment: comment.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit review");
      onSubmitted();
      setRating(0);
      setComment("");
    } catch (e: any) {
      Alert.alert("Error", e.message || "Failed to submit review");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.overlay}
      >
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.header}>
            <Text style={styles.title}>Rate {sellerName}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Feather name="x" size={22} color={colors.text} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>How was your experience with this seller?</Text>

          <View style={styles.starsRow}>
            {[1, 2, 3, 4, 5].map((star) => (
              <Pressable
                key={star}
                onPress={() => setRating(star)}
                onPressIn={() => setHoveredRating(star)}
                onPressOut={() => setHoveredRating(0)}
                hitSlop={8}
              >
                <Ionicons
                  name={star <= activeRating ? "star" : "star-outline"}
                  size={40}
                  color={star <= activeRating ? "#F5A623" : colors.borderLight}
                />
              </Pressable>
            ))}
          </View>

          {activeRating > 0 && (
            <Text style={styles.ratingLabel}>{STAR_LABELS[activeRating]}</Text>
          )}

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Add a comment (optional)</Text>
            <TextInput
              style={styles.commentInput}
              value={comment}
              onChangeText={setComment}
              placeholder="Share your experience with this seller..."
              placeholderTextColor={colors.textMuted}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={300}
            />
            <Text style={styles.charCount}>{comment.length}/300</Text>
          </View>

          <Pressable
            style={[styles.submitBtn, (rating === 0 || loading) && styles.submitBtnDisabled]}
            onPress={handleSubmit}
            disabled={rating === 0 || loading}
          >
            {loading ? (
              <ActivityIndicator color={colors.white} size="small" />
            ) : (
              <Text style={styles.submitBtnText}>Submit Review</Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (c: ColorPalette) => StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  sheet: {
    backgroundColor: c.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingBottom: 40,
    paddingTop: 12,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: c.border,
    alignSelf: "center",
    marginBottom: 20,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  title: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    marginBottom: 24,
  },
  starsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 12,
    marginBottom: 8,
  },
  ratingLabel: {
    textAlign: "center",
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: "#F5A623",
    marginBottom: 20,
  },
  inputGroup: {
    marginTop: 8,
    marginBottom: 24,
  },
  label: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
    marginBottom: 8,
  },
  commentInput: {
    backgroundColor: c.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    padding: 12,
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.text,
    minHeight: 90,
  },
  charCount: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "right",
    marginTop: 4,
  },
  submitBtn: {
    backgroundColor: c.accent,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
  },
  submitBtnDisabled: {
    opacity: 0.5,
  },
  submitBtnText: {
    fontSize: 16,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
});
