import React from "react";

interface IconProps {
  name: string;
  size?: number;
  color?: string;
}

function makeIcon(family: string) {
  const C = ({ name, size: _size, color: _color, ...rest }: IconProps) =>
    React.createElement("span", {
      "data-testid": `icon-${family}-${name}`,
      "data-icon-family": family,
      "data-icon-name": name,
      "data-icon": name,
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
export const EvilIcons = makeIcon("EvilIcons");
export const Fontisto = makeIcon("Fontisto");
export const Foundation = makeIcon("Foundation");
export const Octicons = makeIcon("Octicons");
export const SimpleLineIcons = makeIcon("SimpleLineIcons");
export const Zocial = makeIcon("Zocial");

export default {
  Feather,
  Ionicons,
  MaterialIcons,
  MaterialCommunityIcons,
  FontAwesome,
  FontAwesome5,
  AntDesign,
  Entypo,
  EvilIcons,
  Fontisto,
  Foundation,
  Octicons,
  SimpleLineIcons,
  Zocial,
};
