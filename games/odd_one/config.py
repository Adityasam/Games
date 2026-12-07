"""Every difficulty knob for Odd One. Tune here; nothing else hard-codes these.

Amounts are listed per round, easiest first, and must shrink each round.
The odd tile gets base +/- amount (the sign is random unless noted).
"""

GAME_ID = "odd-one"
EPOCH_ISO = "2026-12-07"  # puzzle #1

GRID_SIZES = (3, 4, 5, 6, 7)

# Daily type rotates through this list by puzzle number.
TYPES = ("shade", "rotation", "size", "corners")

AMOUNTS = {
    # OKLCH lightness difference (0-1 scale). Hue and chroma never change.
    "shade": (0.10, 0.07, 0.05, 0.035, 0.025),
    # Degrees of extra tilt.
    "rotation": (20.0, 14.0, 10.0, 7.0, 5.0),
    # Relative size change: 0.2 = 20% larger or smaller.
    "size": (0.20, 0.14, 0.10, 0.07, 0.05),
    # Corner radius change, as a fraction of the shape's side (radius range 0-0.5).
    "corners": (0.25, 0.18, 0.13, 0.09, 0.06),
}

# Base style ranges.
SHADE_LIGHTNESS = (0.50, 0.78)    # base OKLCH L for the Shade type
SHADE_CHROMA = (0.09, 0.14)       # tried from high to low until both shades fit sRGB
COLOR_LIGHTNESS = 0.70            # shape colour for the other types
COLOR_CHROMA = 0.13
SHAPE_SIZE = 0.62                 # shape side as a fraction of the tile
SIZE_BASE = (0.52, 0.62)          # base shape size for the Size type (room to grow 20%)
CORNER_BASE = (0.08, 0.42)        # base corner radius range for the Corners type
DEFAULT_RADIUS = 0.18             # corner radius when corners aren't the difference
