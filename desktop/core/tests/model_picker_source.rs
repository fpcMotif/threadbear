// Picking a model, or a provider to run one, goes through the one model picker
// (`ModelPickerView` + `PickerHost` in `desktop/gpui/src/composer_chips.rs`),
// never a custom `PopupMenu` / `dropdown_button` / `menu_owned` of models or
// providers.
//
// The one intentional exception outside `composer_chips.rs` is
// `settings_window/small_jobs.rs` (adding a provider to the small-job fallback
// priority list, not picking a model or provider to run a thread).
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Menu builder triggers whose enclosing block must not enumerate models or
/// providers outside `composer_chips.rs`.
const MENU_BUILDERS: &[&str] = &[
    "PopupMenu",
    "PopupMenuItem",
    "dropdown_button(",
    "menu_owned(",
];

/// Model / provider data or setter references that belong only in `PickerHost`
/// (`composer_chips.rs`), not in a custom popup menu.
const MODEL_PROVIDER_TOKENS: &[&str] = &[
    ".models",
    ".effort_levels",
    "logins.providers",
    "pool_providers",
    "set_model(",
    "provider_title(",
];

/// Exact-count allowlist of non-picker provider menus (`rel_path`, `count`).
const ALLOWED_FILES: &[(&str, usize)] = &[(
    "gpui/src/settings_window/small_jobs.rs",
    1, // "Add Provider" appends to the small-job fallback priority list, not a thread model picker.
)];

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

fn is_ident_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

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
            i = j;
        } else if c == b'"' {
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
    let mut cut = code.len();
    for needle in ["#[cfg(test)]\nmod ", "#[cfg(all(test"] {
        if let Some(at) = code.find(needle) {
            cut = cut.min(at);
        }
    }
    code[..cut].to_owned()
}

/// Find the innermost `{ ... }` brace block containing `pos`.
fn enclosing_brace_block(code: &str, pos: usize) -> Option<(usize, usize)> {
    let b = code.as_bytes();
    let mut left = pos;
    let mut depth = 0i32;
    let open = loop {
        if left == 0 {
            return None;
        }
        left -= 1;
        match b[left] {
            b'}' => depth += 1,
            b'{' => {
                if depth == 0 {
                    break left;
                }
                depth -= 1;
            }
            _ => {}
        }
    };
    let mut right = open + 1;
    depth = 1;
    while right < b.len() && depth > 0 {
        match b[right] {
            b'{' => depth += 1,
            b'}' => depth -= 1,
            _ => {}
        }
        right += 1;
    }
    Some((open, right))
}

fn contains_token(haystack: &str, token: &str) -> bool {
    let b = haystack.as_bytes();
    let starts_ident = token.as_bytes().first().is_some_and(|&c| is_ident_byte(c));
    let ends_ident = token.as_bytes().last().is_some_and(|&c| is_ident_byte(c));
    for (at, _) in haystack.match_indices(token) {
        if starts_ident && at > 0 && is_ident_byte(b[at - 1]) {
            continue;
        }
        let end = at + token.len();
        if ends_ident && end < b.len() && is_ident_byte(b[end]) {
            continue;
        }
        return true;
    }
    false
}

/// Returns `(block_open_line, matched_builder, matched_model_token)` for each
/// distinct enclosing `{ ... }` block that both builds a popup menu and
/// references model/provider picker data.
fn custom_model_menu_blocks(code: &str) -> Vec<(usize, &'static str, &'static str)> {
    let mut seen_blocks = std::collections::HashSet::new();
    let mut hits = Vec::new();
    for &builder in MENU_BUILDERS {
        let b = code.as_bytes();
        let starts_ident = builder
            .as_bytes()
            .first()
            .is_some_and(|&c| is_ident_byte(c));
        let ends_ident = builder.as_bytes().last().is_some_and(|&c| is_ident_byte(c));
        for (at, _) in code.match_indices(builder) {
            if starts_ident && at > 0 && is_ident_byte(b[at - 1]) {
                continue;
            }
            let end = at + builder.len();
            if ends_ident && end < b.len() && is_ident_byte(b[end]) {
                continue;
            }
            // Skip `use ... PopupMenu ...;` imports at file/module top.
            let line_start = code[..at].rfind('\n').map_or(0, |p| p + 1);
            if code[line_start..at].trim_start().starts_with("use ") {
                continue;
            }
            let Some((open, close)) = enclosing_brace_block(code, at) else {
                continue;
            };
            if !seen_blocks.insert((open, close)) {
                continue;
            }
            let block = &code[open..close];
            if let Some(&token) = MODEL_PROVIDER_TOKENS
                .iter()
                .find(|&&t| contains_token(block, t))
            {
                let line = code[..at].matches('\n').count() + 1;
                hits.push((line, builder, token));
            }
        }
    }
    hits.sort_by_key(|&(line, _, _)| line);
    hits
}

#[test]
fn no_custom_model_or_provider_menus_outside_composer_chips() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_owned();
    let mut files = Vec::new();
    rust_files(&desktop.join("gpui/src"), &mut files);
    files.sort();
    assert!(
        files
            .iter()
            .any(|f| f.ends_with("gpui/src/composer_chips.rs")),
        "composer_chips.rs wasn't found, so this test isn't scanning desktop/gpui/src"
    );

    let allowed: HashMap<&str, usize> = ALLOWED_FILES.iter().copied().collect();
    let mut observed: HashMap<String, usize> = HashMap::new();
    let mut violations = Vec::new();

    for file in files
        .iter()
        .filter(|f| !f.ends_with("gpui/src/composer_chips.rs") && !is_test_file(f))
    {
        let rel = file
            .strip_prefix(&desktop)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let code = code_only(&std::fs::read_to_string(file).unwrap());
        let hits = custom_model_menu_blocks(&code);
        if hits.is_empty() {
            continue;
        }
        *observed.entry(rel.clone()).or_insert(0) += hits.len();
        if let Some(&expected) = allowed.get(rel.as_str()) {
            if hits.len() != expected {
                violations.push(format!(
                    "{rel}: expected {expected} allowlisted provider menu block(s), found {} ({hits:?})",
                    hits.len()
                ));
            }
        } else {
            for (line, builder, token) in hits {
                violations.push(format!(
                    "{rel}:{line}: menu `{builder}` references `{token}` (use `PickerHost` + `ModelPickerView` in composer_chips.rs)"
                ));
            }
        }
    }

    for &(rel, expected) in ALLOWED_FILES {
        let count = observed.get(rel).copied().unwrap_or(0);
        assert_eq!(
            count, expected,
            "allowlist entry for {rel} expected {expected} hit(s), saw {count}; tighten ALLOWED_FILES if removed"
        );
    }

    assert!(
        violations.is_empty(),
        "picking a model or provider must open the one `PickerHost` model picker (`composer_chips.rs`), never a custom popup menu:\n{}",
        violations.join("\n")
    );
}

#[test]
fn model_picker_view_uses_picker_host_and_is_not_duplicated() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_owned();
    let chips_path = desktop.join("gpui/src/composer_chips.rs");
    let chips = code_only(&std::fs::read_to_string(&chips_path).unwrap());
    let squashed: String = chips.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        squashed.contains("struct ModelPickerView")
            && squashed.contains("fn new(host: PickerHost,"),
        "ModelPickerView::new in composer_chips.rs must take `PickerHost`"
    );

    let mut files = Vec::new();
    rust_files(&desktop.join("gpui/src"), &mut files);
    files.sort();
    let mut call_sites = 0usize;
    let mut duplicate_defs = Vec::new();
    for file in files.iter().filter(|f| !is_test_file(f)) {
        let rel = file
            .strip_prefix(&desktop)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let code = code_only(&std::fs::read_to_string(file).unwrap());
        if rel != "gpui/src/composer_chips.rs" && code.contains("struct ModelPickerView") {
            duplicate_defs.push(rel);
        }
        call_sites += code.matches("ModelPickerView::new(").count();
    }
    assert!(
        duplicate_defs.is_empty(),
        "ModelPickerView must live only in composer_chips.rs, found duplicates in: {}",
        duplicate_defs.join(", ")
    );
    assert!(
        call_sites >= 4,
        "expected ModelPickerView::new across composer, schedule editor, and reviewers; found only {call_sites}"
    );
}

#[test]
fn scanner_flags_custom_model_menu_and_ignores_unrelated_menus() {
    let sample = r#"
use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};

fn unrelated_menu(items: &[String]) {
    let _ = dropdown_button("sort", btn, px(140.), move |mut menu: PopupMenu, _, _, _| {
        for label in items {
            menu = menu.item(PopupMenuItem::new(label.clone()));
        }
        menu
    });
}

fn bad_model_menu(account: &Account) {
    let _ = dropdown_button("model", btn, px(180.), move |mut menu: PopupMenu, _, _, _| {
        for m in &account.models {
            menu = menu.item(PopupMenuItem::new(m.title.clone()).on_click(move |_, _, cx| {
                set_model(m.id.clone(), cx);
            }));
        }
        menu
    });
}
"#;
    let hits = custom_model_menu_blocks(&code_only(sample));
    assert_eq!(
        hits,
        vec![
            (14, "PopupMenu", ".models"),
            (16, "PopupMenuItem", "set_model("),
        ],
        "expected only bad_model_menu blocks to trip, never unrelated_menu"
    );
}
