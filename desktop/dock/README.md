# BearDock for GPUI

Dockable, rearrangeable panel layout for Threadbear: splits, tab groups, and
torn-out windows persisted as plain JSON.

- **`layout/` (`threadbear-dock-layout`)**: pure layout tree and drag decisions
  with zero UI deps (`cargo test -p threadbear-dock-layout`).
- **`threadbear-dock`**: GPUI views re-exporting `threadbear-dock-layout`; apps
  supply panel content through `DockContent`.

## Hosting traps

A window hosting `DockView` must use a transparent titlebar and own titlebar
drags, or AppKit drags the window before a panel's bar receives the drag:

```rust
WindowOptions {
    titlebar: Some(TitlebarOptions { appears_transparent: true, ..Default::default() }),
    app_owns_titlebar_drag: true,
    ..Default::default()
}
```

Panel content beats dock dragging by calling `cx.stop_propagation()` on
`MouseButton::Left` mouse-down, or wrapping non-draggable regions in
`dock_drag_disabled`.

## Demo and tests

```bash
cargo run -p threadbear-dock --bin dock-demo     # saves ~/.beardock-demo-layout.json
BEARDOCK_APPEARANCE=light cargo run -p threadbear-dock --bin dock-demo
```

With `--features automation` (never in releases), `dock-demo` runs scripted
`BEARDOCK_EVENTS` (`src/bin/dock-demo/script.rs`). Capture shots on Tinker Desk
with `desktop/scripts/remote.sh tinker-desk --desk -- bash desktop/dock/shots.sh <name> dark '<events>'`,
or drive real CGEvents with `pointer-test.sh`. Headless view tests (on a check
host): `cargo test -p threadbear-dock --features automation --test press`.

## Platform and GPUI caveats

- **Ghost:** GPUI cannot transform a subtree, so the ghost renders a second live
  copy (`ghost = true`, rem-scaled, pixel parts clipped) over a tilted plate.
- **Springs:** closed-form elapsed-time `SpringConfig` drops frames instead of
  slowing when the main thread stalls.
- **Torn-out windows:** macOS moves/fades via AppKit (`src/platform.rs`).
  Windows/X11 fall back to native titlebar drag without drop targets; Wayland
  cannot read global pointer position or place windows, so use the compass's
  Window button and Put Back menu. Empty torn-out windows stay visible (GPUI
  has no window hide).
