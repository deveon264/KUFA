import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["__tests__/**/*.test.ts", "__tests__/**/*.test.tsx"],
    setupFiles: ["./__tests__/setup.ts"],
    globals: false,
    pool: "forks",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
      "@react-native-async-storage/async-storage": path.resolve(
        __dirname,
        "__tests__/__mocks__/async-storage.ts",
      ),
      "react-native": path.resolve(
        __dirname,
        "__tests__/__mocks__/react-native.tsx",
      ),
      "react-native-gesture-handler": path.resolve(
        __dirname,
        "__tests__/__mocks__/react-native-gesture-handler.tsx",
      ),
      "react-native-safe-area-context": path.resolve(
        __dirname,
        "__tests__/__mocks__/react-native-safe-area-context.ts",
      ),
      "expo-device": path.resolve(
        __dirname,
        "__tests__/__mocks__/expo-device.ts",
      ),
      "expo-notifications": path.resolve(
        __dirname,
        "__tests__/__mocks__/expo-notifications.ts",
      ),
      "expo-constants": path.resolve(
        __dirname,
        "__tests__/__mocks__/expo-constants.ts",
      ),
      "expo-router": path.resolve(
        __dirname,
        "__tests__/__mocks__/expo-router.ts",
      ),
      "expo-linear-gradient": path.resolve(
        __dirname,
        "__tests__/__mocks__/expo-linear-gradient.tsx",
      ),
      "@expo/vector-icons": path.resolve(
        __dirname,
        "__tests__/__mocks__/expo-vector-icons.tsx",
      ),
      "@workspace/api-client-react": path.resolve(
        __dirname,
        "__tests__/__mocks__/api-client-react.ts",
      ),
    },
  },
});
