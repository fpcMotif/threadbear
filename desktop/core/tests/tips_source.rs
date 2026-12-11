// Every control's tooltip in the GPUI app goes through tips.rs (`Tip::tip`, or
// highlights.rs's `tipped`, which uses it): the activity log names a click by
// the tooltip of what's under the pointer, and one made another way names
// nothing (desktop/gpui/src/tips.rs). A kit component's own `.tooltip("words")`
// (a Button, a Switch) is the kit's, and stays.
//
// In addition, every `Button::new(`, `Switch::new(` and `MacSwitch::new(` in
// non-test `desktop/gpui/src` must actually carry a tooltip (`.tooltip(`,
// `.tip(`, or wrapped in `tipped(`, `tipped_as(`, `picker_button(`, or
// `dropdown_button(`; `MacSwitch` may also sit directly inside a holder div
// with `.tip(` / `.tooltip(`).
use std::path::{Path, PathBuf};

/// What makes a tooltip without the helper.
const OTHER_WAYS: &[&str] = &[
    "Tooltip::new(",
    ".tooltip(|",
    ".tooltip(move |",
    ".hoverable_tooltip(",
];

/// Wrappers that supply a tooltip to the control passed inside them.
const TIP_WRAPPERS: &[&str] = &["tipped", "tipped_as", "picker_button", "dropdown_button"];

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

fn is_test_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n == "tests.rs" || n.ends_with("_tests.rs"))
}

/// Blank comments, strings and char literals to spaces (preserving newlines and
/// byte offsets) and drop `#[cfg(test)]` / `#[cfg(all(test, ...))]` modules.
fn code_only(text: &str) -> String {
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
        } else if (c == b'r' || ((c == b'b' || c == b'c') && b.get(i + 1) == Some(&b'r')))
            && (i == 0 || !is_ident_byte(b[i - 1]))
        {
            let r_pos = if c == b'r' { i } else { i + 1 };
            let mut j = r_pos + 1;
            let mut hashes = 0usize;
            while b.get(j) == Some(&b'#') {
                hashes += 1;
                j += 1;
            }
            if b.get(j) != Some(&b'"') {
                out[i] = c;
                i += 1;
                continue;
            }
            j += 1;
            while j < b.len() {
                if b[j] == b'"'
                    && b[j + 1..]
                        .iter()
                        .take(hashes)
                        .filter(|&&h| h == b'#')
                        .count()
                        == hashes
                {
                    j += 1 + hashes;
                    break;
                }
                if b[j] == b'\n' {
                    out[j] = b'\n';
                }
                j += 1;
            }
            out[i] = b'"';
            if j > 0 && j <= b.len() {
                out[j - 1] = b'"';
            }
            i = j;
        } else if c == b'"' {
            out[i] = b'"';
            i += 1;
            while i < b.len() && b[i] != b'"' {
                if b[i] == b'\\' {
                    i += 1;
                }
                if i < b.len() && b[i] == b'\n' {
                    out[i] = b'\n';
                }
                i += 1;
            }
            if i < b.len() {
                out[i] = b'"';
            }
            i += 1;
        } else if c == b'\'' {
            if b.get(i + 1) == Some(&b'\\') {
                let mut j = i + 2;
                while j < b.len() && b[j] != b'\'' {
                    j += 1;
                }
                i = (j + 1).min(b.len());
            } else if b.get(i + 2) == Some(&b'\'') {
                i += 3;
            } else {
                out[i] = c;
                i += 1;
            }
        } else {
            out[i] = c;
            i += 1;
        }
    }
    let code = String::from_utf8(out).unwrap_or_default();
    strip_test_modules(&code)
}

fn strip_test_modules(code: &str) -> String {
    let mut cut = code.len();
    for needle in ["#[cfg(test)]\nmod ", "#[cfg(all(test"] {
        if let Some(at) = code.find(needle) {
            cut = cut.min(at);
        }
    }
    // Also catch `#[cfg(test)]` followed by another attribute (e.g. `#[expect(...)]`)
    // and then `mod tests`.
    let mut search = 0;
    while let Some(rel) = code[search..cut].find("#[cfg(test)]") {
        let pos = search + rel;
        let rest = code[pos + "#[cfg(test)]".len()..cut].trim_start();
        if rest.starts_with("mod ") || rest.starts_with("pub mod ") {
            cut = cut.min(pos);
            break;
        }
        if rest.starts_with("#[") {
            // Skip following attributes on the module item.
            let mut k = 0;
            let bytes = rest.as_bytes();
            while k < bytes.len() {
                while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if rest[k..].starts_with("#[") {
                    let mut depth = 0i32;
                    while k < bytes.len() {
                        if bytes[k] == b'[' {
                            depth += 1;
                        } else if bytes[k] == b']' {
                            depth -= 1;
                            if depth == 0 {
                                k += 1;
                                break;
                            }
                        }
                        k += 1;
                    }
                } else {
                    break;
                }
            }
            if rest[k..].starts_with("mod ") || rest[k..].starts_with("pub mod ") {
                cut = cut.min(pos);
                break;
            }
        }
        search = pos + "#[cfg(test)]".len();
    }
    code[..cut].to_owned()
}

fn is_ident_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

fn is_open(c: u8) -> bool {
    matches!(c, b'(' | b'[' | b'{')
}

fn is_close(c: u8) -> bool {
    matches!(c, b')' | b']' | b'}')
}

fn assignment(b: &[u8], i: usize) -> bool {
    b[i] == b'='
        && b.get(i + 1) != Some(&b'=')
        && b.get(i + 1) != Some(&b'>')
        && (i == 0 || !matches!(b[i - 1], b'=' | b'<' | b'>' | b'!'))
}

/// The builder chain around offset `at`, with what's inside its own brackets
/// (children, closures, arguments) dropped.
fn chain_at(code: &str, at: usize) -> String {
    let b = code.as_bytes();
    let mut start = at;
    let mut depth = 0i32;
    while start > 0 {
        let c = b[start - 1];
        if is_close(c) {
            depth += 1;
        } else if is_open(c) {
            if depth == 0 {
                break;
            }
            depth -= 1;
        } else if depth == 0 && (c == b';' || c == b',' || assignment(b, start - 1)) {
            break;
        }
        start -= 1;
    }
    let mut end = at;
    depth = 0;
    while end < b.len() {
        let c = b[end];
        if is_open(c) {
            depth += 1;
        } else if is_close(c) {
            if depth == 0 {
                break;
            }
            depth -= 1;
        } else if depth == 0 && (c == b';' || c == b',') {
            break;
        }
        end += 1;
    }
    let mut flat = String::new();
    depth = 0;
    for &c in &b[start..end] {
        if is_close(c) {
            depth -= 1;
        }
        if depth == 0 {
            flat.push(c as char);
        }
        if is_open(c) {
            depth += 1;
        }
    }
    flat
}

/// Returns the `(open_paren_index, callee_ident)` of the directly enclosing
/// call `callee(..., <at>, ...)`, if `<at>` sits inside a parenthesized call.
fn enclosing_call(code: &str, at: usize) -> Option<(usize, &str)> {
    let b = code.as_bytes();
    let mut i = at;
    let mut depth = 0i32;
    while i > 0 {
        i -= 1;
        let c = b[i];
        if is_close(c) {
            depth += 1;
        } else if is_open(c) {
            if depth == 0 {
                if c != b'(' {
                    return None;
                }
                let mut end = i;
                while end > 0 && b[end - 1].is_ascii_whitespace() {
                    end -= 1;
                }
                let mut start = end;
                while start > 0 && is_ident_byte(b[start - 1]) {
                    start -= 1;
                }
                if start < end {
                    return Some((i, &code[start..end]));
                }
                return None;
            }
            depth -= 1;
        } else if depth == 0 && c == b';' {
            return None;
        }
    }
    None
}

fn has_direct_tip(chain: &str) -> bool {
    chain.contains(".tooltip(") || chain.contains(".tip(")
}

fn forbidden_tooltip_apis(code: &str, rel: &str) -> Vec<String> {
    let mut found = Vec::new();
    for (n, line) in code.lines().enumerate() {
        let squeezed: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if OTHER_WAYS
            .iter()
            .any(|w| squeezed.contains(w) || line.contains(w))
        {
            found.push(format!("{rel}:{}: {}", n + 1, line.trim()));
        }
    }
    found
}

fn untipped_controls(code: &str, rel: &str) -> Vec<String> {
    let mut found = Vec::new();
    let b = code.as_bytes();
    for (needle, allow_parent_child_tip) in [
        ("Button::new(", false),
        ("Switch::new(", false),
        ("MacSwitch::new(", true),
    ] {
        for (at, _) in code.match_indices(needle) {
            if at > 0 && is_ident_byte(b[at - 1]) {
                continue;
            }
            let chain = chain_at(code, at);
            if has_direct_tip(&chain) {
                continue;
            }
            if let Some((open_paren, callee)) = enclosing_call(code, at) {
                if TIP_WRAPPERS.contains(&callee) {
                    continue;
                }
                if allow_parent_child_tip && callee == "child" {
                    let parent = chain_at(code, open_paren);
                    if has_direct_tip(&parent) {
                        continue;
                    }
                }
            }
            let line = code[..at].matches('\n').count() + 1;
            found.push(format!("{rel}:{line} ({needle}...))"));
        }
    }
    found
}

#[test]
fn every_tooltip_goes_through_the_tip_helper() {
    let gpui = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("gpui/src");
    let mut files = Vec::new();
    rust_files(&gpui, &mut files);
    files.sort();
    assert!(
        files.iter().any(|f| f.ends_with("tips.rs")),
        "tips.rs wasn't found, so this test isn't looking in the right place"
    );
    let mut found = Vec::new();
    for file in files
        .iter()
        .filter(|f| !f.ends_with("tips.rs") && !is_test_file(f))
    {
        let rel = file
            .strip_prefix(&gpui)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let code = code_only(&std::fs::read_to_string(file).unwrap());
        found.extend(forbidden_tooltip_apis(&code, &rel));
    }
    assert!(
        found.is_empty(),
        "give these their tooltip with `.tip(...)` (tips.rs) or highlights.rs's `tipped(...)`, so the activity log can name a click on them:\n{}",
        found.join("\n")
    );
}

#[test]
fn every_button_and_switch_has_a_tooltip() {
    let gpui = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("gpui/src");
    let mut files = Vec::new();
    rust_files(&gpui, &mut files);
    files.sort();
    assert!(
        files.iter().any(|f| f.ends_with("memory_vault.rs")),
        "memory_vault.rs wasn't found, so this test isn't looking in the right place"
    );
    let mut found = Vec::new();
    let mut seen_buttons = 0usize;
    let mut seen_switches = 0usize;
    for file in files.iter().filter(|f| !is_test_file(f)) {
        let rel = file
            .strip_prefix(&gpui)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let code = code_only(&std::fs::read_to_string(file).unwrap());
        let b = code.as_bytes();
        seen_buttons += code
            .match_indices("Button::new(")
            .filter(|&(at, _)| at == 0 || !is_ident_byte(b[at - 1]))
            .count();
        seen_switches += code
            .match_indices("MacSwitch::new(")
            .filter(|&(at, _)| at == 0 || !is_ident_byte(b[at - 1]))
            .count();
        found.extend(untipped_controls(&code, &rel));
    }
    assert!(
        seen_buttons > 30 && seen_switches >= 5,
        "only {seen_buttons} buttons and {seen_switches} switches found, so this test isn't scanning the app's controls"
    );
    assert!(
        found.is_empty(),
        "every Button::new / Switch::new / MacSwitch::new control needs a plain-word tooltip (`.tooltip(...)`, `.tip(...)`, or a tip wrapper like `tipped`/`tipped_as`/`picker_button`/`dropdown_button`):\n{}",
        found.join("\n")
    );
}

#[test]
fn scanner_catches_untipped_controls_and_ignores_tests_and_comments() {
    let code = code_only(
        r#"
fn ui() {
    let ok1 = Button::new("a").label("Save").tooltip("Save changes");
    let ok2 = crate::composer_chips::picker_button("p", Button::new("b").small(), &host, |t| t, f, cx);
    let ok3 = crate::popup_host::dropdown_button("d", Button::new("c").ghost(), px(100.), f);
    let ok4 = tipped(Button::new("d").small(), "Help");
    let ok5 = tipped_as(Button::new("e").small(), "Help");
    let ok6 = PushButton::new("pb", "Go", "Go now");
    let ok7 = div().id("h").tip("Toggle thing").child(MacSwitch::new("sw", true));
    // Button::new("commented").label("Ignored");
    let s = "Button::new(\"in-string\") Tooltip::new(\"x\")";
    let bad1 = Button::new("missing").label("Oops");
    let bad2 = Switch::new("missing-switch").checked(true);
    let bad3 = div().id("no-tip").child(MacSwitch::new("missing-mac", false));
    let bad_api = div().hoverable_tooltip(|_, _| {});
}
#[cfg(test)]
mod tests {
    fn sample() {
        let _ = Button::new("test-only");
        let _ = Tooltip::new("test-only");
    }
}
"#,
    );
    assert_eq!(
        untipped_controls(&code, "sample.rs"),
        vec![
            "sample.rs:12 (Button::new(...))".to_owned(),
            "sample.rs:13 (Switch::new(...))".to_owned(),
            "sample.rs:14 (MacSwitch::new(...))".to_owned(),
        ]
    );
    assert_eq!(
        forbidden_tooltip_apis(&code, "sample.rs"),
        vec!["sample.rs:15: let bad_api = div().hoverable_tooltip(|_, _| {});".to_owned()]
    );
}
