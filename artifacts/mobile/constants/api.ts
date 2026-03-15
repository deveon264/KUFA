import { Platform } from "react-native";

function getBaseUrl(): string {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) {
    return `https://${domain}`;
  }
  if (Platform.OS === "web") {
    return "";
  }
  return "http://localhost:80";
}

export const API_BASE = `${getBaseUrl()}/api`;
