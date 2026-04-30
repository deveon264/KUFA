import React from "react";

interface IconProps {
  name?: string;
  size?: number;
  color?: string;
  [key: string]: unknown;
}

function makeIcon(family: string) {
  const C = ({ name, ...rest }: IconProps) =>
    React.createElement("span", {
      "data-icon-family": family,
      "data-icon-name": name,
      ...rest,
    });
  C.displayName = `${family}Icon`;
  return C;
}

export const Feather = makeIcon("Feather");
export const Ionicons = makeIcon("Ionicons");
export const MaterialIcons = makeIcon("MaterialIcons");
export const MaterialCommunityIcons = makeIcon("MaterialCommunityIcons");
export const FontAwesome = makeIcon("FontAwesome");
export const FontAwesome5 = makeIcon("FontAwesome5");
export const AntDesign = makeIcon("AntDesign");
export const Entypo = makeIcon("Entypo");

export default {
  Feather,
  Ionicons,
  MaterialIcons,
  MaterialCommunityIcons,
  FontAwesome,
  FontAwesome5,
  AntDesign,
  Entypo,
};
