---
name: dark mode neutral surface color
description: dark-mode neutral panels use one grayish tone, not navy; admin screens are the exception
---

# Dark mode: no navy on neutral surfaces (mobile app)

In `artifacts/mobile`'s **dark** theme, neutral panels/cards/inputs all settle on
a single grayish tone (`#242928`): `surface`, `surfaceLight`, `card`, and
`inputBg` converge there. The old bluish navy `surface` value (`#222536`) was
removed.

**Why:** the user repeatedly rejected the navy/blue-tinted panels in dark mode
and asked, as a standing rule ("from now onwards, everywhere"), that neutral
surfaces match the grayish card tone shown in their reference screenshots. Note
the codebase had drifted — many screens hardcoded `isDark ? "#242928" : surface`
to dodge the navy; collapsing the token fixes them centrally.

**How to apply:**
- Don't reintroduce a navy / blue-tinted color for neutral dark surfaces; use the
  grayish tokens.
- **Exception:** the admin shop-review screens (`app/admin/index.tsx`,
  `app/admin/shop/[id].tsx`) deliberately use a separate navy/gradient
  (`#1F2937` / `#334155`) added at the user's request — leave those unless the
  user explicitly asks to change them.
