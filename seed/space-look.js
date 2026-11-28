// A look a space can wear (its `theme`, see `Look` in `theme.js`), kept for the spaces that already wear it. A new
// space wears the app's look (`theme.js`) unless the person asks for another; this is not a default to reach for.
// It is dense and calm, so a space full of figures and tables reads at a glance. Neutral greys, cards a step off the sheet with no shadow, inner tiles on `wash`, outlined
// controls, green and red change badges, and one accent for what is chosen, the main action and a single series.
//
// The accent tells the person's areas apart: give the spaces of one area the same one (work blue, home orange…), and
// a space within another wears the outer one's unless it names its own.
//
//   import { spaceLook } from "../../space-look.js";
//   export const theme = spaceLook("blue");

/** The accents a space can take, each with its chart colours led by it. */
const ACCENTS = {
  blue: {
    dark: { accent: "#3080ff", series: ["#3080ff", "#00d5be", "#a684ff", "#80cd00", "#fcbb00", "#ff667f"] },
    light: { accent: "#155dfc", series: ["#155dfc", "#00a294", "#7f22fe", "#62a400", "#dd7400", "#e70044"] },
  },
  orange: {
    dark: { accent: "#fe6e00", series: ["#fe6e00", "#fcbb00", "#80cd00", "#00bcfe", "#a684ff", "#ff667f"] },
    light: { accent: "#f54900", series: ["#f54900", "#dd7400", "#62a400", "#00a5ef", "#7f22fe", "#e70044"] },
  },
  green: {
    dark: { accent: "#00c758", series: ["#00c758", "#00bcfe", "#a684ff", "#fcbb00", "#fe6e00", "#ff667f"] },
    light: { accent: "#008236", series: ["#008236", "#00a5ef", "#7f22fe", "#dd7400", "#f54900", "#e70044"] },
  },
  violet: {
    dark: { accent: "#8e51ff", series: ["#8e51ff", "#00d5be", "#fcbb00", "#ff667f", "#3080ff", "#80cd00"] },
    light: { accent: "#7008e7", series: ["#7008e7", "#00a294", "#dd7400", "#e70044", "#155dfc", "#62a400"] },
  },
};

/** @param {keyof typeof ACCENTS} name @returns {import("./theme.js").Look} */
export const spaceLook = (name) => {
  const tint = ACCENTS[name] ?? ACCENTS.blue;
  return {
    backdrop: "none",
    radius: { small: 6, control: 8, box: 12, card: 20 },
    dark: {
      window: "#0a0a0ae8",
      pane: "#0f0f0ff7",
      panel: "#171717",
      menu: "#1f1f1f",
      raised: "#262626",
      hover: "#ffffff0a",
      wash: "#262626a6",
      glass: "#ffffff14",
      sunken: "#00000059",
      line: "#262626",
      lineStrong: "#404040",
      fg: "#fafafa",
      muted: "#a1a1a1",
      faint: "#737373",
      accentSoft: `${tint.dark.accent}33`,
      onAccent: "#ffffff",
      ok: "#80cd00",
      okSoft: "#192e0399",
      bad: "#ff667f",
      badSoft: "#4d021899",
      warn: "#fcbb00",
      ...tint.dark,
    },
    light: {
      window: "#f5f5f5e6",
      pane: "#fffffff7",
      panel: "#f7f7f7",
      menu: "#ffffff",
      raised: "#ebebeb",
      hover: "#0000000a",
      wash: "#0000000a",
      glass: "#ffffffd9",
      sunken: "#00000008",
      line: "#ebebeb",
      lineStrong: "#d4d4d4",
      fg: "#0a0a0a",
      muted: "#737373",
      faint: "#a1a1a1",
      accentSoft: `${tint.light.accent}2b`,
      onAccent: "#ffffff",
      ok: "#3d6300",
      okSoft: "#d8f999",
      bad: "#a30037",
      badSoft: "#ffccd3",
      warn: "#953d00",
      ...tint.light,
    },
  };
};
