// Top-level panels stay cached (`AnyView::from(...).cached(...)` in
// `desktop/gpui/src/shell.rs`) so scrolling or animating one pane doesn't
// redraw its siblings, and `app.rs`'s `thread.event` handler routes events to
// open panes and returns early without unconditionally calling `cx.notify()`
// on the root `Threadbear` entity (which would redraw the sidebar, main panel,
// and side pane on every streamed reply token).
use std::path::Path;

fn strip_comments(text: &str) -> String {
    let text = text.replace("\r\n", "\n");
    let b = text.as_bytes();
    let mut out = vec![b' '; b.len()];
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'\n' {
            out[i] = b'\n';
            i += 1;
        } else if c == b'/' && b.get(i + 1) == Some(&b'/') {
            while i < b.len() && b[i] != b'\n' {
                i += 1;
            }
        } else if c == b'/' && b.get(i + 1) == Some(&b'*') {
            i += 2;
            let mut depth = 1u32;
            while i < b.len() && depth > 0 {
                if b[i] == b'/' && b.get(i + 1) == Some(&b'*') {
                    depth += 1;
                    i += 2;
                } else if b[i] == b'*' && b.get(i + 1) == Some(&b'/') {
                    depth -= 1;
                    i += 2;
                } else {
                    if b[i] == b'\n' {
                        out[i] = b'\n';
                    }
                    i += 1;
                }
            }
        } else {
            out[i] = c;
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

/// Extract the brace-delimited body `{ ... }` starting at the first `{` at or
/// after `needle`.
fn brace_body_after<'a>(code: &'a str, needle: &str) -> Option<&'a str> {
    let at = code.find(needle)?;
    let open = at + code[at..].find('{')?;
    let b = code.as_bytes();
    let mut i = open + 1;
    let mut depth = 1i32;
    while i < b.len() && depth > 0 {
        match b[i] {
            b'{' => depth += 1,
            b'}' => depth -= 1,
            _ => {}
        }
        i += 1;
    }
    Some(&code[open..i])
}

fn has_cached_any_view(body: &str) -> bool {
    let compact: String = body.split_whitespace().collect();
    compact.contains("AnyView::from(") && compact.contains(").cached(")
}

#[test]
fn shell_keeps_cached_any_view_on_top_level_panels() {
    let shell_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("gpui/src/shell.rs");
    let code = strip_comments(&std::fs::read_to_string(&shell_path).unwrap());

    let panel_view =
        brace_body_after(&code, "fn panel_view(").expect("fn panel_view wasn't found in shell.rs");

    let threads_arm = brace_body_after(panel_view, "THREADS =>")
        .expect("THREADS => arm wasn't found in shell.rs panel_view");
    assert!(
        has_cached_any_view(threads_arm),
        "shell.rs `THREADS =>` panel must wrap SidebarView in `AnyView::from(...).cached(...)`"
    );

    let main_arm = brace_body_after(panel_view, "MAIN =>")
        .expect("MAIN => arm wasn't found in shell.rs panel_view");
    assert!(
        has_cached_any_view(main_arm),
        "shell.rs `MAIN =>` panel must wrap MainPanelView in `AnyView::from(...).cached(...)`"
    );

    let side_section = brace_body_after(&code, "fn render_side_section(")
        .expect("fn render_side_section wasn't found in shell.rs");
    assert!(
        has_cached_any_view(side_section),
        "shell.rs `render_side_section` must wrap SectionView in `AnyView::from(...).cached(...)`"
    );
}

#[test]
fn thread_event_arm_returns_without_notifying_root_app() {
    let app_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("gpui/src/app.rs");
    let code = strip_comments(&std::fs::read_to_string(&app_path).unwrap());

    let arm = brace_body_after(&code, "\"thread.event\" =>")
        .expect("\"thread.event\" => arm wasn't found in app.rs");
    assert!(
        !arm.contains("cx.notify()"),
        "app.rs `\"thread.event\"` arm must not call `cx.notify()` on the root Threadbear entity; each pane flushes its own events"
    );
    let trimmed = arm.trim_end().trim_end_matches('}').trim_end();
    assert!(
        trimmed.ends_with("return;"),
        "app.rs `\"thread.event\"` arm must end with `return;` so it skips the tail `cx.notify()` at the end of the notification dispatcher"
    );
}

#[test]
fn scanner_checks_cached_view_and_early_return() {
    let ok = "THREADS => { AnyView::from(view)\n    .cached(StyleRefinement::default()) }";
    let bad = "THREADS => { div().child(view) }";
    assert!(has_cached_any_view(
        brace_body_after(ok, "THREADS =>").unwrap()
    ));
    assert!(!has_cached_any_view(
        brace_body_after(bad, "THREADS =>").unwrap()
    ));
}
