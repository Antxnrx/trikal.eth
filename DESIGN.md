---
name: trikal
description: A title match for one liquidity vault, broadcast on a two-tone board and recorded on an ivory scoresheet.
colors:
  ink: "#12110e"
  ink-2: "#1a1915"
  ink-3: "#25231e"
  ink-line: "#34312a"
  ink-deep: "#0c0b09"
  clock-well: "#0d0c0a"
  board-square: "#201e19"
  code-well: "#060605"
  on-ink: "#ede8dc"
  on-ink-2: "#aaa496"
  paper: "#f2ede2"
  paper-2: "#e7e0cf"
  paper-3: "#ddd5c2"
  paper-line: "#d3c9b3"
  on-paper: "#1a1813"
  on-paper-2: "#5a5446"
  flag: "#e5533d"
  flag-paper: "#b3261e"
  rule-on-ink: "#e8a640"
  rule-on-paper: "#985000"
  v1-on-ink: "#93a1ff"
  v1-on-paper: "#3043c4"
  v2-on-ink: "#45d3b3"
  v2-on-paper: "#007a65"
typography:
  display:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.9rem, 3.2vw, 3.1rem)"
    fontWeight: 760
    lineHeight: 1.02
    letterSpacing: "-0.028em"
    fontVariation: "'wdth' 118"
  headline:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.75rem, 3.2vw, 2.75rem)"
    fontWeight: 760
    lineHeight: 1.05
    letterSpacing: "-0.025em"
    fontVariation: "'wdth' 122"
  title:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.15rem, 1.7vw, 1.4rem)"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 112"
  player:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.6rem"
    fontWeight: 760
    lineHeight: 1
    fontVariation: "'wdth' 118"
  body:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
    fontFeature: "'tnum' 1"
  button:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "14.5px"
    fontWeight: 650
    lineHeight: 1
    fontVariation: "'wdth' 110"
  clock:
    fontFamily: "JetBrains Mono, ui-monospace, Menlo, monospace"
    fontSize: "clamp(1.6rem, 2.4vw, 2.15rem)"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.02em"
    fontFeature: "'tnum' 1"
  number:
    fontFamily: "JetBrains Mono, ui-monospace, Menlo, monospace"
    fontSize: "14.5px"
    fontWeight: 500
    fontFeature: "'tnum' 1"
  label:
    fontFamily: "JetBrains Mono, ui-monospace, Menlo, monospace"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.07em"
rounded:
  none: "0px"
  sm: "2px"
  md: "3px"
  case: "6px 6px 3px 3px"
spacing:
  sp-1: "4px"
  sp-2: "8px"
  sp-3: "12px"
  sp-4: "16px"
  sp-5: "24px"
  sp-6: "32px"
  sp-7: "48px"
  sp-8: "72px"
  sp-9: "112px"
components:
  button-primary:
    backgroundColor: "{colors.on-ink}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 18px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "transparent"
    textColor: "{colors.on-ink}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.on-ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 18px"
    height: "44px"
  nav-top:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink-2}"
    padding: "0 clamp(16px, 4vw, 48px)"
    height: "56px"
  clock-case:
    backgroundColor: "{colors.ink-3}"
    rounded: "{rounded.case}"
    padding: "14px 10px 10px"
  clock-face-on:
    backgroundColor: "{colors.clock-well}"
    textColor: "{colors.on-ink}"
    typography: "{typography.clock}"
    rounded: "{rounded.md}"
    padding: "12px 14px"
  clock-face-idle:
    backgroundColor: "{colors.clock-well}"
    textColor: "{colors.on-ink-2}"
    typography: "{typography.clock}"
    rounded: "{rounded.md}"
    padding: "12px 14px"
  meter:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.on-paper}"
    rounded: "{rounded.none}"
    padding: "{spacing.sp-5}"
  stamp:
    backgroundColor: "transparent"
    textColor: "{colors.on-paper-2}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "5px 7px"
  tag:
    backgroundColor: "transparent"
    textColor: "{colors.on-paper-2}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "4px 6px"
  quote-card:
    backgroundColor: "{colors.ink-2}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.none}"
    padding: "{spacing.sp-5}"
  mandate:
    backgroundColor: "{colors.ink-2}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.none}"
    padding: "{spacing.sp-5}"
  code-block:
    backgroundColor: "{colors.code-well}"
    textColor: "{colors.on-ink}"
    typography: "{typography.number}"
    rounded: "{rounded.none}"
    padding: "16px 24px"
---

# Design System: trikal

## Overview

**Creative North Star: "The Title Match"**

trikal is staged as a chess championship: the rule holds the title (the money), and an AI challenger takes it only by winning clearly over three windows in a row, while ties keep the champion. The system borrows two registers from that world and keeps them apart. The **broadcast** is a dark walnut board where the live game plays: candles, ranges, the match clock, the evaluation bar. The **bulletin** is an ivory scoresheet where the record is kept: meters, crosstable, scoresheet, forest plot. Passages alternate between the two grounds like squares on a board, and a strip of alternating squares marks every seam where a dark passage meets a light one.

The density is a tournament bulletin's: tables with double rules under the header, monospaced figures everywhere a number appears, hairline borders instead of cards floating on shadows, and chess annotation glyphs doing the work an icon set would do elsewhere. Headlines are full sentences set in an expanded grotesque, in sentence case, because they are read rather than scanned. The page refuses the DeFi dashboard of stat tiles, a line chart and rounded cards; every element here has a match counterpart (a clock, an eval bar, a crosstable, a stamp on a scoresheet).

Colour is scarce by design. The grounds are warm near-black and warm ivory; the candles are white and black pieces; and hue belongs only to the three players (rule amber, v1 blue, v2 green), each retuned per ground so it stays legible on ink and on paper. A single signal red marks refusals, the live dot and the clock's flag.

**Key Characteristics:**
- Two grounds, ink (board) and paper (scoresheet), alternating by passage, with a checkered board edge at each ink/paper seam.
- Hue reserved for the three players; candles are white pieces (closed higher, filled Bone) and black pieces (closed lower, ink fill with an Ash outline).
- Archivo expanded (wdth 110 to 125) for headlines, names and buttons; Archivo at normal width for prose; JetBrains Mono for every number.
- Square corners almost everywhere; the only rounding is the chess clock's case and faces.
- Flat surfaces separated by 1px lines and tonal steps, not shadows.
- Chess notation as the icon system: `!` best in window, `=` hold, `→` moved, `×` refused, `1.` move numbers.

## Colors

A warm walnut-and-ivory board with three player colours and one signal red; everything else is a tonal step of the two grounds.

### Primary
- **Rule Amber** (`rule-on-ink` / `rule-on-paper`): the colour of the rule, the default title holder. Lit clock face border and pip, the vault's held range on the candle board ("the money is here"), the rule's meter, quote card and forest-plot line. It is also the amber square in the trikal mark. On ink it is a bright honey; on paper it deepens to a burnt umber so it reads as text on ivory.

### Secondary
- **Challenger Blue** (`v1-on-ink` / `v1-on-paper`): v1, the AI that picks its own range. Periwinkle on ink, a deep ultramarine on paper.

### Tertiary
- **Challenger Green** (`v2-on-ink` / `v2-on-paper`): v2, the AI that picks when while the rule picks the range. Mint on ink, a deep teal on paper. In the forest plot it also marks a value that came out better than the rule.

### Neutral
- **Walnut Ink** (`ink`): the board ground: page body, hero, nav, dark passages, and the fill of black candles.
- **Raised Ink** (`ink-2`): the even board squares behind the candles, quote and analysis surfaces on ink, the verify panel.
- **Clock Case** (`ink-3`): the chess-clock case, the eval bar's empty track, decision pins, the dark square of the mark.
- **Board Square** (`board-square`): the odd 4-hour columns of the candle board, alternating with Raised Ink so each column reads as one square.
- **Clock Well** (`clock-well`): the recessed glass of each clock face.
- **Deep Ink** (`ink-deep`): the final "Check it yourself" passage and the footer, one step darker than the board.
- **Code Well** (`code-well`): terminal blocks, the darkest surface in the system.
- **Ink Rule** (`ink-line`): every hairline and border on ink; also the scrollbar thumb.
- **Bone** (`on-ink`): primary text on ink, white candles, the primary button fill, the eval bar's takeover line.
- **Ash** (`on-ink-2`): secondary text on ink, axis labels, black-candle outlines and wicks, idle clock faces.
- **Scoresheet Ivory** (`paper`): the light passages (the match, the scoresheet).
- **Dark Square** (`paper-2`): the tests passage and inset surfaces on paper, the other colour of a light board.
- **Deeper Square** (`paper-3`): inset surfaces inside a Dark Square passage.
- **Paper Rule** (`paper-line`): every hairline on paper.
- **Printer's Black** (`on-paper`): text on paper; also the "arena" player colour on paper.
- **Pencil** (`on-paper-2`): secondary text on paper, stamps and tags at rest.

### Signal
- **Flag Red** (`flag`): the live dot, the fallen-flag mark on the clock, refused decision pins on the board, the refused verify state, and the `×` glyph on ink.
- **Flag Red on Paper** (`flag-paper`): the `×` refused glyph on ivory, where Flag Red is too light to read as text.

### Named Rules
**The Players Own The Hue Rule.** Hue is reserved for rule, v1 and v2. Grounds, text, candles, buttons, focus rings and table chrome are neutral. If a new element needs colour and is not a player (or a refusal), it does not get colour.

**The Retune Per Ground Rule.** A player colour is never carried across grounds as one value. Each player has an on-ink and an on-paper value, switched by the passage's ground, and components reach the player through the passage rather than a fixed hex. "Arena" (the combined strategy) is not a colour of its own: it takes the ground's text colour.

**The White And Black Pieces Rule.** Candles are chess pieces, never green and red. A candle that closed higher is a filled Bone piece; one that closed lower is an ink-filled piece outlined in Ash.

## Typography

**Display Font:** Archivo, variable width and weight (with Helvetica Neue, Arial)
**Body Font:** Archivo at 100% width (same fallbacks)
**Label/Mono Font:** JetBrains Mono (with ui-monospace, Menlo)

**Character:** One grotesque in two stances: stretched wide and heavy for the broadcast voice (headlines, player names, the mark, buttons), and at normal width for reading. Every figure, from a clock reading to a basis-point score, is monospaced and tabular, so columns of numbers line up like a printed crosstable.

### Hierarchy
- **Display** (760, clamp 1.9 to 3.1rem, line-height 1.02, wdth 118, max 22ch): the single hero sentence.
- **Headline** (760, clamp 1.75 to 2.75rem, line-height 1.05, wdth 122, max 26ch): one per passage, written as a full sentence ("The latest move, in the players' own words").
- **Title** (700, clamp 1.15 to 1.4rem, line-height 1.2, wdth 112): sub-passages within a passage, preceded by generous space (72px above).
- **Player** (760, wdth 118, 1.35 to 1.6rem, in the player's colour): the name of a strategy on the clock, meters and quote cards. The mark sets at wdth 125.
- **Body** (400, 17px, line-height 1.6): prose. Lead paragraphs cap at 72ch, notes at 80ch, the hero subhead at 64ch; secondary text takes the ground's muted colour.
- **Button** (650, 14.5px, wdth 110): action labels.
- **Clock** (Mono 600, clamp 1.6 to 2.15rem, -0.02em): the countdown and the challenger's gap on the clock faces.
- **Number** (Mono, tabular): prices (22px 600 on the board), scores, table figures, axis labels (11px), tooltips, proof hashes.
- **Label** (Mono 600, 10 to 12px, 0.07 to 0.1em tracking, uppercase): table column heads, stamps, tags, forest-plot group names, the "Live" indicator and the market pair.

### Named Rules
**The Sentence Case Rule.** Headlines are full sentences and are set in sentence case. Capitals are reserved for the small mono labels (column heads, stamps, tags).

**The Every Number Is Mono Rule.** Any figure the reader might compare (price, score, time, count, hash) is set in JetBrains Mono with tabular numerals. The body also enables tabular numerals so stray figures in prose align.

**The Stretch Means Voice Rule.** Width above 100% is the broadcast voice: display, headline, title, player names, buttons, the mark. Prose stays at 100%.

## Layout

The page is a vertical sequence of full-bleed passages, each with its own ground: hero and board (ink), the match (paper), the latest move (ink), the scoresheet (paper), the tests (dark-square paper), the rules (ink), and verification (deep ink), closed by the footer. Content sits in a 1240px column inside each passage; the hero runs wider (1480px) so the candle board can use the screen.

The first viewport is the broadcast: the headline and subhead on the left, the match clock on the right (a two-column grid of content and auto width, bottom-aligned), the full-width candle board under both with the eval bar as a 56px column on its right edge, and the full verify line in a bordered panel below.

Spacing runs on a nine-step scale from 4px to 112px. Passages open with 112px above and 72px below; horizontal gutters are fluid (clamp 16px to 48px). Inside components the common steps are 12px, 16px and 24px. Two consecutive paper passages drop the board edge and use a hairline with 72px top padding instead.

Responsive behaviour: below 900px the section links in the nav disappear; below 860px the hero's clock drops under the copy and the meters stack (borders switch from right to bottom); below 700px the eval bar turns horizontal and sits under the board; below 480px the nav keeps only the vault link. Wide tables scroll horizontally inside their container with a 640px minimum width rather than squeezing.

### Named Rules
**The Board Edge Rule.** Wherever an ink passage meets a paper one, a 10px strip of alternating 20px ink and paper squares runs across the top of the incoming passage. Two passages on the same ground never show the edge.

**The Column Is A Square Rule.** On the candle board each 4-hour window is one column, alternating between two ink tones, so time reads as squares on a board. The future up to the next move is hatched at 45 degrees.

## Elevation & Depth

The system is flat. Depth comes from tonal steps within a ground (ink, raised ink, clock case, clock well, code well; paper, dark square, deeper square) and from 1px borders in the ground's line colour. The sticky nav is the one translucent surface: ink at 92% with a 10px backdrop blur and slight saturation boost. The clock face that is running gets a subtle vertical gradient from a lighter ink into its well, like lit glass.

### Shadow Vocabulary
- **Piece shadow** (`box-shadow: 0 1px 3px rgb(0 0 0 / .25)`): only under the diamond marker that slides along a challenge meter's track.
- **Live beat** (an expanding Flag Red ring, 0 to 7px over 2s): the live dot in the nav.
- **Fresh move** (a ground-text ring expanding to 24px over 2.4s): the latest-move card when a new decision arrives.

### Named Rules
**The Flat Board Rule.** Surfaces never float. A container is separated by a hairline or a tonal step; shadows exist only as the two motion pulses above and the one piece marker.

## Shapes

Square corners are the default for every surface: buttons, meters, quote cards, tables, stamps, tags, the verify panel, code blocks and the eval bar. The single rounded object is the chess clock: its case has 6px top corners and 3px bottom corners, its faces have 3px corners, and each face carries a plunger on top (a short bar that drops and narrows to a 2px coloured line when that face is running). Focus rings round to 2px; legend and price tags on the board use 2px.

Recurring geometry: the meter's marker is a 16px square rotated 45 degrees (a diamond); streak pips are 18px squares; stamps are rotated -2 degrees like a rubber stamp on paper; the verify checkbox is a drawn square with a CSS check. Table headers sit on a 3px double rule. Lines on charts are dashed for a contender's range and solid for the range that holds the money.

## Components

### Buttons
Blunt and square, like the keys of a demonstration board.
- **Shape:** square corners, 44px minimum height, 18px side padding.
- **Primary:** Bone fill, ink text, Bone border.
- **Hover / Focus:** inverts to transparent with Bone text over 0.2s; presses down 1px on active. Focus is a 2px ring in the ground's text colour, offset 3px.
- **Ghost:** transparent with Bone text and an Ink Rule border that brightens to Bone on hover.
- **Step buttons (analysis board):** the same inversion on either ground, 40px tall; disabled at 35% opacity.

### Navigation
A sticky 56px ink bar: the mark (a 2x2 board icon with one Bone and one Rule Amber square) set in expanded Archivo, section links at 14px in Ash brightening to Bone on hover, and on the right a "Live" indicator (mono uppercase with the pulsing Flag Red dot) plus external links. The mark repeats smaller in the footer.

### Match Clock (signature)
A two-faced chess clock in a Clock Case housing. The holder's face is lit: border and plunger in the holder's player colour, a small fallen-flag mark in the corner, the countdown to the next move in Clock type. The strongest challenger's face is idle: Ash text, its name dimmed, showing its gap in bps (or "level") and its streak ("0 of 3"). Under the case, a one-line footer gives the schedule and the move and refusal counts in bold mono.

### Candle Board (signature)
A full-width SVG on ink. White and black candles over alternating 4-hour columns, a dotted price grid, mono axis labels, and the last price as a Bone tag on a dashed line. Each player's current range is a band: dashed edges for contenders, a solid edge plus a 14% tint for the range that holds the money, with a label in the player's colour. Price tags for each player stack at the right edge, filled for the holder and outlined for the others. Decision pins sit along the bottom: neutral for a hold, Bone-filled for a move, Flag Red outline for a refusal; they are focusable and reveal a mono tooltip. The future up to the next move is hatched and labelled with the countdown.

### Eval Bar (signature)
A 22px vertical bar on the board's right edge, borrowed from chess engine broadcasts. The strongest challenger's share fills from the top in its colour, a Bone line marks the takeover threshold, and the value reads vertically in mono. The challenger's name sits above, the holder's below, the streak count under that. At level it dims to 35%. Below 700px it lies horizontal.

### Challenge Meters
Three columns in one bordered strip on paper, one per player. Each has the player name and a stamp ("holds the money" stamped in the player colour, or "challenger" in Pencil), a large mono figure, a track divided into eight alternating squares with a zero line and a takeover line, and a diamond marker that slides to the current value (1.2s ease). Streak pips (three squares) fill in the player colour. The holder's meter and a challenger that is ahead take a 9 to 10% tint of their colour.

### Scoresheet and Crosstable
Printed tables: mono uppercase column heads on a 3px double rule, 1px row lines, tabular mono figures right-aligned, a 4% row tint on hover. Move numbers are bold ("1.") in the first column. The best figure in a window is bold with a `!`; reference rows (holding the tokens) are italic and muted under a dashed rule; the sum column is bold behind a solid left rule. A notation key under the scoresheet explains every glyph.

### Quote Cards
The latest move as one card per player on the inset surface, bordered in the ground's line colour. The player name in Player type, a stamp reading "followed" (in the player colour) or "not followed", the action in 650 weight, and the reasoning as a blockquote opened by a large curly quote in the player colour. The card the money followed takes the player-colour border and an 8% tint. Above the cards, the data the players saw sits in a mono inset.

### Forest Plot
The three tests as an SVG forest plot on dark-square paper: uppercase mono group heads, Archivo row labels, a 2px zero line, each comparison as a 2.5px confidence interval in the player colour with a dot outlined in the ground. Values are mono; worse-than-rule values are bold in the text colour, better ones bold in Challenger Green. Labels carry a ground-coloured halo so they stay legible over gridlines.

### Folds
Disclosure rows between hairlines, with a drawn chevron (a rotated bordered square) that turns over 0.3s on open. The summary is 600 weight and underlines on hover. Consecutive folds share one hairline.

### Stamps and Tags
Stamps: mono uppercase 10.5px, 1.5px border, rotated -2 degrees, in Pencil at rest and in the player colour when affirmative. Tags: mono uppercase 10px with a 1px line border, set inline after a name ("manages the money", "test").

### Mandate and Code Blocks
The rules of the match sit in a bordered inset at a larger reading size (17 to 21px, 500 weight). Terminal commands sit in Code Well blocks with Bone mono text at 13.5px and a relaxed 1.7 line height.

## Do's and Don'ts

### Do:
- **Do** alternate passages between ink and paper by what they hold: the live game on ink, the record on paper, the tests on the Dark Square.
- **Do** mark each ink/paper seam with the 10px checkered board edge (20px squares).
- **Do** route every player colour through the passage's ground so the on-ink or on-paper value is chosen automatically.
- **Do** set every comparable figure in JetBrains Mono with tabular numerals.
- **Do** write headlines as full sentences in sentence case, expanded Archivo at 760.
- **Do** use chess notation (`!`, `=`, `→`, `×`, `1.`) and explain it in a visible key wherever it appears in a table.
- **Do** show the holder with a solid edge and a fill, and contenders with dashed or outlined forms.
- **Do** use the shared easing (cubic-bezier(.16, 1, .3, 1)) for value changes, and let reduced-motion collapse every animation and transition.

### Don't:
- **Don't** build the DeFi dashboard: no stat-tile grids, no generic line-chart hero, no floating rounded cards.
- **Don't** colour candles green and red; they are white and black pieces.
- **Don't** give hue to anything that is not a player or a refusal.
- **Don't** use one hex for a player on both grounds.
- **Don't** set Flag Red as text on paper; use Flag Red on Paper.
- **Don't** add drop shadows to lift surfaces; separate them with a hairline or a tonal step.
- **Don't** round corners outside the chess clock.
- **Don't** set headlines in all caps.
