import { Platform } from "react-native";

export function buildWsUrl(token: string): string | null {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;

  let httpUrl: string;
  if (domain) {
    httpUrl = `https://${domain}/api/messages/ws`;
  } else if (Platform.OS === "web" && typeof window !== "undefined") {
    httpUrl = `${window.location.origin}/api/messages/ws`;
  } else {
    return null;
  }

  const wsUrl = httpUrl.replace(/^http/, "ws");
  const sep = wsUrl.includes("?") ? "&" : "?";
  return `${wsUrl}${sep}token=${encodeURIComponent(token)}`;
}
