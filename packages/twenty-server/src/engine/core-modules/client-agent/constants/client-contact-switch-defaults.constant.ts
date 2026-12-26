// Permission switches of a client contact, kept as keys in
// clientContact.otherFields. A missing key means the default below.
export const CLIENT_CONTACT_SWITCH_DEFAULTS = {
  canShareRequirements: true,
  canViewShortlists: true,
  canGiveFeedback: true,
  // Agency contacts only: whether the end client may be named to them
  canSeeEndClient: false,
} as const;

export type ClientContactSwitchName =
  keyof typeof CLIENT_CONTACT_SWITCH_DEFAULTS;
