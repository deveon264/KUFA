import * as React from "react";
import * as Feather from "react-feather";
import MdiIcon from "@mdi/react";
import * as MdiPaths from "@mdi/js";

export type CategoryIconSet = "feather" | "mci";

export interface CategoryIconProps {
  iconSet: CategoryIconSet;
  name: string;
  size?: number;
  color?: string;
  className?: string;
  strokeWidth?: number;
}

const FEATHER_FALLBACK = "package";
const MCI_FALLBACK = "mdiHelpCircleOutline";

function toPascalCase(value: string): string {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join("");
}

const featherRegistry = Feather as unknown as Record<
  string,
  React.ComponentType<Feather.IconProps>
>;
const mdiRegistry = MdiPaths as unknown as Record<string, string>;

export function CategoryIcon({
  iconSet,
  name,
  size = 24,
  color,
  className,
  strokeWidth,
}: CategoryIconProps): React.ReactElement {
  if (iconSet === "mci") {
    const exportKey = "mdi" + toPascalCase(name);
    const path = mdiRegistry[exportKey] ?? mdiRegistry[MCI_FALLBACK];
    return (
      <MdiIcon
        path={path}
        size={size / 24}
        color={color}
        className={className}
      />
    );
  }

  const exportKey = toPascalCase(name);
  const Component =
    featherRegistry[exportKey] ?? featherRegistry[toPascalCase(FEATHER_FALLBACK)];
  return (
    <Component
      size={size}
      color={color}
      className={className}
      strokeWidth={strokeWidth}
    />
  );
}
