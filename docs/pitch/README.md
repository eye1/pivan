# Pivan pitch deck

[`pivan-pitch.pdf`](pivan-pitch.pdf) is the pitch deck: eighteen slides for an engineer who already builds with coding agents. The ask is to install Pivan and run one real task through it.

| File              | What it is                                                           |
| ----------------- | -------------------------------------------------------------------- |
| `pivan-pitch.pdf` | The deck, as presented                                               |
| `deck.html`       | The source: one 1920×1080 section per slide, with its own stylesheet |
| `visuals.html`    | The source of the four diagrams used in the README and the overview  |

The screenshots are the curated product images in [`../images/`](../images/); the deck holds no copies of its own.

## Changing the deck

Edit `deck.html`, then render the PDF again with Chrome and commit both files:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --no-pdf-header-footer --print-to-pdf="$PWD/docs/pitch/pivan-pitch.pdf" "file://$PWD/docs/pitch/deck.html"
```

Look at every page of the PDF afterwards, not at the HTML in a browser: the two can differ. Blurred shadows, for example, print as solid black rectangles, which is why the stylesheet has none.

## Changing the diagrams

Four diagrams from the deck are also used in the [README](../../README.md) and the [product overview](../product-overview.md): `pitch-cover`, `structure-curve`, `workability-sketch` and `detail-levels` in [`../images/`](../images/). They are drawn larger than on the slides, so that they stay readable at the width of a page.

Edit `visuals.html`, then take one screenshot per diagram. The part after `#` selects the diagram: `cover` (700 px high), `curve` and `sketch` (760 px high), `depth` (1360 px high).

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=1800,760 --screenshot="$PWD/structure-curve.png" "file://$PWD/docs/pitch/visuals.html#curve"
```

Convert each screenshot to lossless WebP without metadata (for example `cwebp -lossless`) and replace the file in `docs/images/`.

## Rules the deck follows

- The wording matches the [README](../../README.md) and the [product overview](../product-overview.md). When one changes, change the others.
- Figures are dated and come from one workspace: 3,077 tasks completed across 11 projects as of 14 December 2026, 2,155 of them on Pivan itself, and a median of 36 minutes from creating a task to closing it over the 30 days to that date. Update the date when you update a number.
- No invented customers, market statistics or competitor comparisons. The two charts drawn by hand (how a project slows down, how much structure to enforce) illustrate the argument and are not measurements.
- The limits are stated on their own slide: it is the same model, there is no spending cap, the flow is guidance and not a sandbox, and it is not an enterprise product.
