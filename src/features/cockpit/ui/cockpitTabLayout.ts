// Row-major packing: only the fitting prefix uses row one. The remaining
// buttons share row two, even when it must overflow horizontally.
export function packCockpitTabs(widths: number[], availableWidth: number, gap: number) {
  let row = 1;
  let offset = 0;
  return widths.map((width, index) => {
    if (row === 1 && index > 0 && offset + width > availableWidth) {
      row = 2;
      offset = 0;
    }
    const placement = { row, offset };
    offset += width + gap;
    return placement;
  });
}
