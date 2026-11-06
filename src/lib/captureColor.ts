const CSS_NUMBER = "[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:e[+-]?\\d+)?%?";
const SRGB_COLOR = new RegExp(
  `^color\\(srgb\\s+(${CSS_NUMBER})\\s+(${CSS_NUMBER})\\s+(${CSS_NUMBER})(?:\\s*\\/\\s*(${CSS_NUMBER}))?\\s*\\)$`,
  "i",
);

const NEUTRAL_OKLAB = new RegExp(
  `^oklab\\((${CSS_NUMBER})\\s+([+-]?0(?:\\.0*)?)\\s+([+-]?0(?:\\.0*)?)(?:\\s*\\/\\s*(${CSS_NUMBER}))?\\s*\\)$`,
  "i",
);

/** Adapt in-gamut sRGB and WebKit's neutral disabled-control Oklab; reject other spaces. */
export function captureCompatibleColor(value: string): string {
  const neutral = NEUTRAL_OKLAB.exec(value.trim());
  if (neutral) {
    const lightness = Number.parseFloat(neutral[1]) / (neutral[1].endsWith("%") ? 100 : 1);
    const alphaText = neutral[4] ?? "1";
    const alpha = Number.parseFloat(alphaText) / (alphaText.endsWith("%") ? 100 : 1);
    if (lightness >= 0 && lightness <= 1 && alpha >= 0 && alpha <= 1) {
      // With a=b=0, each linear-sRGB channel is L cubed. Apply the sRGB transfer curve.
      const linear = lightness ** 3;
      const channel =
        255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055);
      return `rgba(${channel}, ${channel}, ${channel}, ${alpha})`;
    }
    return value;
  }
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
