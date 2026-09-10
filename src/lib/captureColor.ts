const CSS_NUMBER = "[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:e[+-]?\\d+)?%?";
const SRGB_COLOR = new RegExp(
  `^color\\(srgb\\s+(${CSS_NUMBER})\\s+(${CSS_NUMBER})\\s+(${CSS_NUMBER})(?:\\s*\\/\\s*(${CSS_NUMBER}))?\\s*\\)$`,
  "i",
);

/** Only adapt in-gamut sRGB; other color spaces/syntax remain renderer errors. */
export function captureCompatibleColor(value: string): string {
  const match = SRGB_COLOR.exec(value.trim());
  if (!match) return value;
  const channels = match
    .slice(1, 4)
    .concat(match[4] ?? "1")
    .map((channel) => {
      const number = Number.parseFloat(channel);
      return channel.endsWith("%") ? number / 100 : number;
    });
  if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 1)) {
    return value;
  }
  const [red, green, blue, alpha] = channels;
  return `rgba(${red * 255}, ${green * 255}, ${blue * 255}, ${alpha})`;
}
