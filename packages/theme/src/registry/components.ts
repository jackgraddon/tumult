import type { TokenDef } from "../types.ts";

const v = (name: string): string => `var(--${name})`;

/**
 * Component tier. Components reference semantic/component tokens only —
 * never primitives.
 */
export const COMPONENT_TOKENS: TokenDef[] = [
    // Shell
    { name: "control-radius", tier: "component", kind: "radius", value: v("radius-md"), description: "Inputs / buttons / rows." },
    { name: "focus-ring-color", tier: "component", kind: "color", value: v("focus-ring"), description: "Focus outline colour." },
    { name: "focus-ring-outline", tier: "component", kind: "border-width", value: v("focus-ring-width"), description: "Focus outline thickness." },

    // Guild rail
    { name: "rail-gap", tier: "component", kind: "spacing", value: v("space-2"), description: "Vertical gap between rail tiles." },
    { name: "rail-item-bg-hover", tier: "component", kind: "color", value: v("state-hover"), description: "Rail item hover." },
    { name: "rail-item-bg-active", tier: "component", kind: "color", value: v("state-selected"), description: "Rail item active." },
    { name: "rail-tile-radius", tier: "component", kind: "radius", description: "Rail tile radius when idle (circle). Use a percentage so the morph to the active radius is smooth." },
    { name: "rail-tile-radius-active", tier: "component", kind: "radius", value: v("control-radius"), description: "Rail tile radius when selected (squircle)." },
    { name: "rail-tile-motion-duration", tier: "component", kind: "motion", value: v("motion-base"), description: "Rail tile idle → active transition duration." },
    { name: "rail-tile-motion-ease", tier: "component", kind: "motion", value: v("motion-ease"), description: "Rail tile idle → active easing." },

    // User bar (the account panel at the bottom of the rail + room list)
    { name: "userbar-bg", tier: "component", kind: "color", value: v("surface-raised"), description: "User bar background." },
    { name: "userbar-border", tier: "component", kind: "color", value: v("border-default"), description: "User bar top border." },
    { name: "userbar-height", tier: "component", kind: "size", value: v("layout-bottom-bar-height"), description: "User bar height (top border included)." },
    { name: "userbar-padding-x", tier: "component", kind: "spacing", value: v("space-2"), description: "User bar horizontal padding." },
    { name: "userbar-gap", tier: "component", kind: "spacing", value: v("space-2"), description: "Gap between the avatar and the status text." },

    // Room list
    { name: "roomlist-bg", tier: "component", kind: "color", value: v("surface-pane"), description: "Room list background." },    { name: "roomlist-item-bg-hover", tier: "component", kind: "color", value: v("state-hover"), description: "Room item hover." },
    { name: "roomlist-item-bg-active", tier: "component", kind: "color", value: v("state-selected"), description: "Room item active." },
    { name: "roomlist-item-text", tier: "component", kind: "color", value: v("text-secondary"), description: "Room item text." },
    { name: "roomlist-item-text-active", tier: "component", kind: "color", value: v("text-primary"), description: "Active room text." },
    { name: "roomlist-item-radius", tier: "component", kind: "radius", value: v("control-radius"), description: "Room item radius." },
    { name: "roomlist-item-padding-y", tier: "component", kind: "spacing", value: v("space-1"), description: "Room item vertical padding (density anchor)." },

    // Timeline
    { name: "timeline-bg", tier: "component", kind: "color", value: v("surface-base"), description: "Timeline background." },
    { name: "timeline-day-divider", tier: "component", kind: "color", value: v("text-muted"), description: "Day divider text." },
    { name: "timeline-unread-divider", tier: "component", kind: "color", value: v("danger"), description: "Unread divider." },
    { name: "timeline-mention-bg", tier: "component", kind: "color", value: v("mention"), description: "Mention / jump flash highlight." },
    { name: "timeline-row-gap", tier: "component", kind: "spacing", value: v("space-2"), description: "Message gap." },
    { name: "timeline-row-padding-x", tier: "component", kind: "spacing", value: v("space-3"), description: "Message horizontal padding." },
    { name: "timeline-row-padding-y", tier: "component", kind: "spacing", value: v("space-1"), description: "Message vertical padding." },
    { name: "timeline-quote-bar-width", tier: "component", kind: "border-width", value: v("border-width-accent"), description: "Quote / reply accent bar." },
    { name: "timeline-flash-duration", tier: "component", kind: "motion", value: v("motion-slow"), description: "Jump-to-message flash." },
    { name: "skeleton-surface", tier: "component", kind: "color", value: v("surface-inset"), description: "Loading skeleton fill — a surface colour, not content text." },
    { name: "skeleton-shimmer-surface", tier: "component", kind: "color", value: v("surface-hover"), description: "Loading skeleton shimmer wash." },
    { name: "skeleton-shimmer-duration", tier: "component", kind: "motion", description: "Loading skeleton shimmer cycle." },
    { name: "skeleton-shimmer-ease", tier: "component", kind: "motion", value: v("motion-ease"), description: "Loading skeleton shimmer easing." },
    { name: "navigation-skeleton-duration", tier: "component", kind: "motion", description: "Minimum time a room switch shows its skeleton." },

    // Media renderer
    { name: "media-image-max-width", tier: "component", kind: "size", description: "Inline image max width." },
    { name: "media-image-max-height", tier: "component", kind: "size", description: "Inline image max height." },
    { name: "media-video-max-width", tier: "component", kind: "size", description: "Inline video max width." },
    { name: "media-video-max-height", tier: "component", kind: "size", description: "Inline video max height." },
    { name: "media-audio-max-width", tier: "component", kind: "size", description: "Inline audio max width." },

    // Link preview card (under a message's text)
    { name: "link-preview-bg", tier: "component", kind: "color", value: v("surface-raised"), description: "Link preview card background." },
    { name: "link-preview-border", tier: "component", kind: "color", value: v("border-default"), description: "Link preview card outline." },
    { name: "link-preview-accent", tier: "component", kind: "color", value: v("accent"), description: "Link preview card leading accent bar." },
    { name: "link-preview-accent-width", tier: "component", kind: "border-width", value: v("border-width-accent"), description: "Link preview card leading accent bar width." },
    { name: "link-preview-radius", tier: "component", kind: "radius", value: v("control-radius"), description: "Link preview card and thumbnail corner radius." },
    { name: "link-preview-padding", tier: "component", kind: "spacing", value: v("space-3"), description: "Link preview card padding." },
    { name: "link-preview-gap", tier: "component", kind: "spacing", value: v("space-1"), description: "Gap between a link preview's site, title, description and thumbnail." },
    { name: "link-preview-max-width", tier: "component", kind: "size", description: "Link preview card max width." },
    { name: "link-preview-image-max-height", tier: "component", kind: "size", description: "Link preview thumbnail max height." },

    // Composer
    { name: "composer-bg", tier: "component", kind: "color", value: v("surface-pane"), description: "Composer background." },
    { name: "composer-input-bg", tier: "component", kind: "color", value: v("surface-inset"), description: "Composer input background." },
    { name: "composer-input-border", tier: "component", kind: "color", value: v("border-default"), description: "Composer input border." },
    { name: "composer-row-height", tier: "component", kind: "size", value: v("layout-bottom-bar-height"), description: "Minimum height of the composer's input row, top border included; matches the user bar by default." },
    { name: "composer-attachment-width", tier: "component", kind: "size", description: "Width of one staged attachment card in the composer tray." },
    { name: "composer-attachment-thumb-height", tier: "component", kind: "size", description: "Height of a staged attachment's thumbnail / file-icon box." },

    // Members
    { name: "members-bg", tier: "component", kind: "color", value: v("surface-pane"), description: "Members pane." },
    { name: "member-dot-size", tier: "component", kind: "size", value: v("presence-dot-size"), description: "Presence dot." },
    { name: "member-shield-size", tier: "component", kind: "size", value: v("verified-badge-size"), description: "Shield shown in place of a verified member's presence dot." },
    { name: "member-badge-radius", tier: "component", kind: "radius", value: v("radius-full"), description: "Member role badge." },
    { name: "member-item-padding-y", tier: "component", kind: "spacing", value: v("space-1"), description: "Member row vertical padding (density anchor)." },
    { name: "profile-card-width", tier: "component", kind: "layout", value: v("layout-profile-card-width"), description: "Member profile card width." },

    // Activity (rich presence)
    { name: "activity-media-size", tier: "component", kind: "size", description: "Artwork thumbnail side in a profile-card activity." },
    { name: "activity-media-small-size", tier: "component", kind: "size", description: "Small badge side in a profile-card activity." },
    { name: "activity-media-radius", tier: "component", kind: "radius", value: v("radius-sm"), description: "Activity artwork corner radius." },
    { name: "activity-progress-height", tier: "component", kind: "size", description: "Activity progress bar thickness." },

    // Buttons
    { name: "button-primary-bg", tier: "component", kind: "color", value: v("accent"), description: "Primary button." },
    { name: "button-primary-bg-hover", tier: "component", kind: "color", value: v("accent-hover"), description: "Primary button hover." },
    { name: "button-primary-text", tier: "component", kind: "color", value: v("accent-contrast"), description: "Primary button text." },
    { name: "button-secondary-bg", tier: "component", kind: "color", value: v("surface-inset"), description: "Secondary button." },
    { name: "button-secondary-bg-hover", tier: "component", kind: "color", value: v("state-hover"), description: "Secondary button hover." },
    { name: "button-secondary-text", tier: "component", kind: "color", value: v("text-primary"), description: "Secondary button text." },
    { name: "button-secondary-border", tier: "component", kind: "color", value: v("border-default"), description: "Secondary button border." },
    { name: "button-danger-bg", tier: "component", kind: "color", value: v("danger"), description: "Danger button." },
    { name: "button-danger-bg-hover", tier: "component", kind: "color", value: v("danger-hover"), description: "Danger button hover." },
    { name: "button-danger-text", tier: "component", kind: "color", value: v("text-on-danger"), description: "Danger button text." },

    // Inputs
    { name: "input-bg", tier: "component", kind: "color", value: v("surface-inset"), description: "Text field background." },
    { name: "input-border", tier: "component", kind: "color", value: v("border-default"), description: "Text field border." },
    { name: "input-text", tier: "component", kind: "color", value: v("text-primary"), description: "Text field text." },
    { name: "input-placeholder", tier: "component", kind: "color", value: v("text-muted"), description: "Text field placeholder." },
    { name: "input-textarea-min-height", tier: "component", kind: "size", description: "Textarea minimum height." },

    // Badges
    { name: "badge-bg", tier: "component", kind: "color", value: v("danger"), description: "Unread badge." },
    { name: "badge-highlight-bg", tier: "component", kind: "color", value: v("danger"), description: "Mention badge." },
    { name: "badge-text", tier: "component", kind: "color", value: v("text-on-danger"), description: "Badge text." },

    // Avatars
    { name: "avatar-bg", tier: "component", kind: "color", value: v("accent"), description: "Avatar fallback." },
    { name: "avatar-text", tier: "component", kind: "color", value: v("accent-contrast"), description: "Avatar initials." },
    { name: "avatar-initials-size", tier: "component", kind: "size", description: "Avatar initials font size." },

    // Overlays / dialogs / menus
    { name: "overlay-bg", tier: "component", kind: "color", value: v("surface-overlay"), description: "Dialog backdrop." },
    { name: "dialog-bg", tier: "component", kind: "color", value: v("surface-raised"), description: "Dialog surface." },
    { name: "dialog-border", tier: "component", kind: "color", value: v("border-default"), description: "Dialog border." },
    { name: "dialog-width", tier: "component", kind: "layout", value: v("layout-dialog-width"), description: "Dialog width before clamp." },
    { name: "dialog-gutter", tier: "component", kind: "spacing", value: v("space-6"), description: "Dialog viewport clamp gutter." },
    { name: "settings-bg", tier: "component", kind: "color", value: v("surface-base"), description: "Settings page background." },
    { name: "settings-nav-bg", tier: "component", kind: "color", value: v("surface-pane"), description: "Settings sidebar background." },
    { name: "settings-nav-item-bg-hover", tier: "component", kind: "color", value: v("state-hover"), description: "Settings sidebar item hover." },
    { name: "settings-nav-item-bg-active", tier: "component", kind: "color", value: v("state-selected"), description: "Settings sidebar current page." },
    { name: "settings-nav-item-danger", tier: "component", kind: "color", value: v("danger"), description: "Settings sidebar destructive item (sign out)." },
    { name: "settings-nav-width", tier: "component", kind: "layout", value: v("layout-settings-nav-width"), description: "Settings sidebar width." },
    { name: "settings-content-width", tier: "component", kind: "layout", value: v("layout-settings-content-width"), description: "Settings page column max width." },
    { name: "settings-content-min-width", tier: "component", kind: "layout", value: v("layout-settings-content-min-width"), description: "Narrowest settings page beside the sidebar; below it the sidebar becomes its own screen." },
    { name: "menu-bg", tier: "component", kind: "color", value: v("surface-raised"), description: "Menu background." },
    { name: "menu-border", tier: "component", kind: "color", value: v("border-default"), description: "Menu border." },
    { name: "menu-min-width", tier: "component", kind: "layout", value: v("layout-menu-min-width"), description: "Menu minimum width." },
    { name: "menu-item-danger", tier: "component", kind: "color", value: v("danger"), description: "Destructive menu item text." },
    { name: "popover-bg", tier: "component", kind: "color", value: v("surface-raised"), description: "Popover background." },
    { name: "popover-border", tier: "component", kind: "color", value: v("border-default"), description: "Popover border." },
    { name: "popover-shadow", tier: "component", kind: "shadow", value: v("shadow-md"), description: "Popover elevation." },

    // Slide-over panels (search, threads)
    { name: "panel-bg", tier: "component", kind: "color", value: v("surface-raised"), description: "Slide-over background." },
    { name: "panel-border", tier: "component", kind: "color", value: v("border-default"), description: "Slide-over border." },
    { name: "panel-width", tier: "component", kind: "layout", value: v("layout-slideover-width"), description: "Slide-over width." },
    { name: "panel-shadow", tier: "component", kind: "shadow", value: v("shadow-panel"), description: "Slide-over edge shadow." },
    { name: "panel-z", tier: "component", kind: "z-index", value: v("z-panel"), description: "In-pane slide-over stacking." },

    // Banners
    { name: "banner-error-bg", tier: "component", kind: "color", value: v("danger"), description: "Error banner." },
    { name: "banner-error-text", tier: "component", kind: "color", value: v("text-on-danger"), description: "Error banner text." },
    { name: "banner-reconnect-bg", tier: "component", kind: "color", value: v("warning"), description: "Warning banner." },
    { name: "banner-reconnect-text", tier: "component", kind: "color", value: v("text-on-warning"), description: "Warning banner text." },
    { name: "banner-action-hover", tier: "component", kind: "color", value: v("surface-hover-contrast"), description: "Banner action hover." },

    // Pickers
    { name: "picker-results-max-height", tier: "component", kind: "size", description: "User picker results height." },

    // Emoji
    { name: "emoji-inline-size", tier: "component", kind: "size", description: "Side of one custom emote rendered inline in a message (MSC2545)." },
    { name: "emoji-picker-width", tier: "component", kind: "layout", description: "Emoji picker panel width." },
    { name: "emoji-picker-height", tier: "component", kind: "size", description: "Emoji picker panel height." },
    { name: "emoji-picker-cell-size", tier: "component", kind: "size", description: "Minimum side of one square emoji cell in the picker grid." },
    { name: "emoji-picker-glyph-size", tier: "component", kind: "size", description: "Size of one emoji (or custom emote) inside a picker cell." },
    { name: "emoji-picker-preview-size", tier: "component", kind: "size", description: "Size of the highlighted emoji in the picker's preview footer." },
    { name: "emoji-pack-dialog-width", tier: "component", kind: "layout", description: "Width of the room emoji-pack manager dialog before viewport clamp." },
    { name: "emoji-pack-list-width", tier: "component", kind: "layout", description: "Width of the pack list column in the emoji-pack manager." },
    { name: "emoji-pack-tile-width", tier: "component", kind: "size", description: "Minimum width of one image tile in the emoji-pack editor grid." },
    { name: "emoji-pack-image-size", tier: "component", kind: "size", description: "Side of one emote preview in the emoji-pack editor." },
    { name: "emoji-personal-pack-min-height", tier: "component", kind: "size", description: "Minimum height of the personal emoji pack editor on the Emoji settings page." },
    { name: "reaction-glyph-size", tier: "component", kind: "size", description: "Size of the emoji or custom emote inside a reaction chip." },
    { name: "sticker-size", tier: "component", kind: "size", description: "Side of the box a sticker message is drawn in (it keeps its aspect inside)." },
    { name: "sticker-picker-cell-size", tier: "component", kind: "size", description: "Side of one sticker tile in the sticker picker." },
    { name: "emoji-suggestion-max-height", tier: "component", kind: "size", description: "Height cap of the composer's inline shortcode suggestions." },
];
