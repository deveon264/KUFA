import { Platform } from "react-native";

export function getBaseUrl(): string {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) return `https://${domain}`;
  if (Platform.OS === "web") return "";
  return "http://localhost:80";
}

const ABSOLUTE_URI_PREFIXES = [
  "http://",
  "https://",
  "data:",
  "file://",
  "ph://",
  "content://",
  "blob:",
  "asset://",
];

function isAbsoluteUri(uri: string): boolean {
  return ABSOLUTE_URI_PREFIXES.some((prefix) => uri.startsWith(prefix));
}

export function resolveImageUri(uri: string | null | undefined): string | null {
  if (!uri) return null;
  if (isAbsoluteUri(uri)) return uri;
  if (uri.startsWith("/")) return `${getBaseUrl()}${uri}`;
  return null;
}

export function isDisplayableImageUri(uri: string | null | undefined): boolean {
  if (!uri) return false;
  return isAbsoluteUri(uri) || uri.startsWith("/");
}
