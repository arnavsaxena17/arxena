// The desktop template's screen size. Coordinates come from the model, so the
// size is pinned here instead of left to the template default: a screenshot at
// one resolution and a click at another silently miss.
export const COMPUTER_DISPLAY_WIDTH = 1280;
export const COMPUTER_DISPLAY_HEIGHT = 800;

// Chrome needs a moment to draw the first paint after it is launched
export const COMPUTER_NAVIGATE_SETTLE_MS = 5_000;
export const COMPUTER_ACTION_SETTLE_MS = 400;
