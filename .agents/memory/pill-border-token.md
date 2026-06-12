---
name: pill border token
description: dark-mode pill/card/button border color convention in the mobile app
---

# Pill border color convention (mobile app)

Bordered **pills/cards/chips/buttons** in `artifacts/mobile` use the `pillBorder`
palette token for their `borderColor`, **not** `borderLight`. (`pillBorder` is a
neutral gray in dark mode and matches `borderLight` in light mode; `borderLight`
is purplish/indigo in dark mode — see `constants/colors.ts` for current values.)

**Why:** the user disliked the purplish pill outlines in **dark mode** and wanted
them to match the neutral gray used on the dashboard summary card / shop stats
strip. Light mode had to stay visually unchanged, so `pillBorder` deliberately
keeps the old `#D3D3D3` value in light mode and only differs in dark.

**How to apply:** when adding a new bordered pill/card/chip/button, set its
`borderColor` to `c.pillBorder`. Leave `borderLight` for its **non-border** uses
(image/banner backgrounds, ripple colors, empty-star icon color, Switch
off-track color) — recoloring the token globally would wrongly change stars and
toggles.
