import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

const ITEM_HEIGHT = 40;
const VISIBLE_ITEMS = 5;
const PICKER_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS;

interface TimePickerModalProps {
  visible: boolean;
  title: string;
  initialMinute: number;
  onCancel: () => void;
  onConfirm: (minute: number) => void;
}

/**
 * Cross-platform time picker that avoids pulling in
 * `@react-native-community/datetimepicker` (extra native module). It
 * renders two scrollable wheels — hour (0-23) and minute (0-55, in 5
 * minute steps) — inside a bottom sheet. The 5-minute step keeps the
 * UI compact and matches typical "bedtime" granularity; users who need
 * exact minutes can still hit any value via the API directly.
 */
export function TimePickerModal({
  visible,
  title,
  initialMinute,
  onCancel,
  onConfirm,
}: TimePickerModalProps) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const initialHour = Math.floor(initialMinute / 60) % 24;
  const initialMinuteOfHour = Math.round((initialMinute % 60) / 5) * 5;

  const [hour, setHour] = useState<number>(initialHour);
  const [minute, setMinute] = useState<number>(
    initialMinuteOfHour === 60 ? 55 : initialMinuteOfHour,
  );

  useEffect(() => {
    if (!visible) return;
    setHour(Math.floor(initialMinute / 60) % 24);
    const m = Math.round((initialMinute % 60) / 5) * 5;
    setMinute(m === 60 ? 55 : m);
  }, [visible, initialMinute]);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);
  const minutes = useMemo(
    () => Array.from({ length: 12 }, (_, i) => i * 5),
    [],
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <Text style={styles.title}>{title}</Text>
          <View style={styles.wheels}>
            <Wheel
              label="Hour"
              data={hours}
              value={hour}
              onChange={setHour}
              format={(v) => v.toString().padStart(2, "0")}
              styles={styles}
            />
            <Text style={styles.colon}>:</Text>
            <Wheel
              label="Minute"
              data={minutes}
              value={minute}
              onChange={setMinute}
              format={(v) => v.toString().padStart(2, "0")}
              styles={styles}
            />
          </View>
          <View style={styles.actions}>
            <Pressable
              style={({ pressed }) => [
                styles.btn,
                styles.btnSecondary,
                pressed && { opacity: 0.85 },
              ]}
              onPress={onCancel}
            >
              <Text style={styles.btnSecondaryText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.btn,
                styles.btnPrimary,
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => onConfirm(hour * 60 + minute)}
            >
              <Text style={styles.btnPrimaryText}>Set time</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

interface WheelProps {
  label: string;
  data: number[];
  value: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
  styles: ReturnType<typeof createStyles>;
}

function Wheel({ label, data, value, onChange, format, styles }: WheelProps) {
  const scrollRef = React.useRef<ScrollView>(null);

  // On open / external value change, jump the scroll position so the
  // current value sits on the centred selection row.
  useEffect(() => {
    const idx = data.indexOf(value);
    if (idx >= 0 && scrollRef.current) {
      // Defer slightly so layout completes before scrolling.
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: idx * ITEM_HEIGHT, animated: false });
      });
    }
  }, [value, data]);

  return (
    <View style={styles.wheelWrap}>
      <Text style={styles.wheelLabel}>{label}</Text>
      <View style={styles.wheelContainer}>
        <View pointerEvents="none" style={styles.wheelHighlight} />
        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          snapToInterval={ITEM_HEIGHT}
          decelerationRate="fast"
          contentContainerStyle={{
            paddingVertical: ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2),
          }}
          onMomentumScrollEnd={(e) => {
            const y = e.nativeEvent.contentOffset.y;
            const idx = Math.max(
              0,
              Math.min(data.length - 1, Math.round(y / ITEM_HEIGHT)),
            );
            const next = data[idx];
            if (typeof next === "number" && next !== value) onChange(next);
          }}
          style={{ height: PICKER_HEIGHT }}
        >
          {data.map((v) => {
            const isSelected = v === value;
            return (
              <Pressable
                key={v}
                style={styles.wheelItem}
                onPress={() => onChange(v)}
              >
                <Text
                  style={[
                    styles.wheelItemText,
                    isSelected && styles.wheelItemTextSelected,
                  ]}
                >
                  {format(v)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.4)",
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: c.background,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 24,
    },
    title: {
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      textAlign: "center",
      marginBottom: 12,
    },
    wheels: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
    },
    colon: {
      fontSize: 24,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      marginTop: 18,
    },
    wheelWrap: {
      alignItems: "center",
    },
    wheelLabel: {
      fontSize: 11,
      color: c.textMuted,
      fontFamily: "Inter_500Medium",
      marginBottom: 6,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    wheelContainer: {
      width: 90,
      height: PICKER_HEIGHT,
      position: "relative",
    },
    wheelHighlight: {
      position: "absolute",
      left: 0,
      right: 0,
      top: ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2),
      height: ITEM_HEIGHT,
      backgroundColor: c.accentMuted,
      borderRadius: 8,
    },
    wheelItem: {
      height: ITEM_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
    },
    wheelItemText: {
      fontSize: 18,
      color: c.textSecondary,
      fontFamily: "Inter_400Regular",
    },
    wheelItemTextSelected: {
      color: c.accent,
      fontFamily: "Inter_600SemiBold",
      fontSize: 22,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
      marginTop: 20,
    },
    btn: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    btnPrimary: {
      backgroundColor: c.accent,
    },
    btnPrimaryText: {
      color: c.white,
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
    },
    btnSecondary: {
      backgroundColor: c.card,
    },
    btnSecondaryText: {
      color: c.text,
      fontSize: 14,
      fontFamily: "Inter_500Medium",
    },
  });
