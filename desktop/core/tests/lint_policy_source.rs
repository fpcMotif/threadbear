// Desktop Rust lint policy across all five crates (`client`, `core`, `dock`,
// `gpui`, `web`):
// 1. `desktop/Cargo.toml` denies `clippy::allow_attributes` and
//    `clippy::allow_attributes_without_reason`.
// 2. Non-test code in all five crates (plus `build.rs`) has zero bare
//    `#[allow(...)]` / `#![allow(...)]` without `reason = "..."`.
// 3. `#[allow(clippy::...)]` / `#![allow(clippy::...)]` (for any Clippy lint
//    other than the `clippy::allow_attributes` self-escape on rustc lints) is
//    forbidden outside the explicit tight allowlist of genuine build, demo,
//    FFI, and cross-OS sites; unconditional exceptions must use
//    `#[expect(clippy::..., reason = "...")]`.
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Exact-count allowlist of non-test files allowed to carry
/// `#[allow(clippy::...)]` / `#![allow(clippy::...)]`.
const ALLOWED_CLIPPY_ALLOWS: &[(&str, usize)] = &[
    ("dock/src/bin/dock-demo/main.rs", 1),
    ("gpui/build.rs", 1),
    ("gpui/src/automation_compat.rs", 1),
    ("gpui/src/terminal.rs", 1),
    ("web/build.rs", 1),
    ("web/src/mac/loader.rs", 1),
    ("web/src/mac/mod.rs", 1),
];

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
    let mut search = 0;
    while let Some(rel) = code[search..cut].find("#[cfg(test)]") {
        let pos = search + rel;
        let rest = code[pos + "#[cfg(test)]".len()..cut].trim_start();
        if rest.starts_with("mod ") || rest.starts_with("pub mod ") {
            cut = cut.min(pos);
            break;
        }
        if rest.starts_with("#[") {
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

#[derive(Debug, PartialEq, Eq)]
struct AllowAttr {
    line: usize,
    has_reason: bool,
    clippy_lints: Vec<String>,
}

/// Extract every `#[allow(...)]` and `#![allow(...)]` attribute from `code`
/// (already stripped of comments, string bodies, and test modules).
fn find_allow_attrs(code: &str) -> Vec<AllowAttr> {
    let b = code.as_bytes();
    let mut attrs = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'#' {
            i += 1;
            continue;
        }
        let start = i;
        let mut j = i + 1;
        if b.get(j) == Some(&b'!') {
            j += 1;
        }
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        if b.get(j) != Some(&b'[') {
            i += 1;
            continue;
        }
        j += 1;
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        if !code[j..].starts_with("allow") {
            i += 1;
            continue;
        }
        let after_allow = j + "allow".len();
        if b.get(after_allow).is_some_and(|&c| is_ident_byte(c)) {
            i += 1;
            continue;
        }
        let mut k = after_allow;
        while k < b.len() && b[k].is_ascii_whitespace() {
            k += 1;
        }
        if b.get(k) != Some(&b'(') {
            i += 1;
            continue;
        }
        let args_start = k + 1;
        let mut depth = 1i32;
        k += 1;
        while k < b.len() && depth > 0 {
            match b[k] {
                b'(' => depth += 1,
                b')' => depth -= 1,
                _ => {}
            }
            k += 1;
        }
        let args_end = k.saturating_sub(1);
        let body = &code[args_start..args_end];
        let mut has_reason = false;
        let mut clippy_lints = Vec::new();
        for item in body.split(',') {
            let item = item.trim();
            if item.is_empty() {
                continue;
            }
            if let Some(rest) = item.strip_prefix("reason") {
                if rest.trim_start().starts_with('=') {
                    has_reason = true;
                    continue;
                }
            }
            let normalized: String = item.split_whitespace().collect();
            if normalized.starts_with("clippy::") && normalized != "clippy::allow_attributes" {
                clippy_lints.push(normalized);
            }
        }
        let line = code[..start].matches('\n').count() + 1;
        attrs.push(AllowAttr {
            line,
            has_reason,
            clippy_lints,
        });
        i = k;
    }
    attrs
}

#[test]
fn desktop_cargo_toml_denies_allow_attributes() {
    let cargo_toml = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("Cargo.toml");
    let text = std::fs::read_to_string(&cargo_toml).unwrap();
    let has_deny = |lint: &str| {
        text.lines().any(|line| {
            let trimmed = line.split('#').next().unwrap_or("").trim();
            trimmed == format!("{lint} = \"deny\"")
        })
    };
    assert!(
        has_deny("allow_attributes"),
        "desktop/Cargo.toml [workspace.lints.clippy] must set `allow_attributes = \"deny\"`"
    );
    assert!(
        has_deny("allow_attributes_without_reason"),
        "desktop/Cargo.toml [workspace.lints.clippy] must set `allow_attributes_without_reason = \"deny\"`"
    );
}

#[test]
fn desktop_non_test_code_enforces_allow_attribute_policy() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_owned();
    let mut files = Vec::new();
    for krate in ["client", "core", "dock", "gpui", "web"] {
        rust_files(&desktop.join(krate).join("src"), &mut files);
        let build_rs = desktop.join(krate).join("build.rs");
        if build_rs.is_file() {
            files.push(build_rs);
        }
    }
    files.sort();
    assert!(
        files.len() > 120,
        "only {} Rust files found across desktop/{{client,core,dock,gpui,web}}",
        files.len()
    );

    let allowed: HashMap<&str, usize> = ALLOWED_CLIPPY_ALLOWS.iter().copied().collect();
    let mut observed: HashMap<String, usize> = HashMap::new();
    let mut bare_allows = Vec::new();
    let mut clippy_violations = Vec::new();

    for file in files.iter().filter(|f| !is_test_file(f)) {
        let rel = file
            .strip_prefix(&desktop)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let code = code_only(&std::fs::read_to_string(file).unwrap());
        let attrs = find_allow_attrs(&code);
        let mut clippy_hits = Vec::new();
        for attr in attrs {
            if !attr.has_reason {
                bare_allows.push(format!("{rel}:{}", attr.line));
            }
            if !attr.clippy_lints.is_empty() {
                clippy_hits.push((attr.line, attr.clippy_lints));
            }
        }
        if !clippy_hits.is_empty() {
            *observed.entry(rel.clone()).or_insert(0) += clippy_hits.len();
            if let Some(&expected) = allowed.get(rel.as_str()) {
                if clippy_hits.len() != expected {
                    clippy_violations.push(format!(
                        "{rel}: expected {expected} allowlisted #[allow(clippy::...)] attribute(s), found {} ({clippy_hits:?})",
                        clippy_hits.len()
                    ));
                }
            } else {
                for (line, lints) in clippy_hits {
                    clippy_violations.push(format!(
                        "{rel}:{line}: #[allow({})]: use #[expect(..., reason = \"...\")] instead",
                        lints.join(", ")
                    ));
                }
            }
        }
    }

    for &(rel, expected) in ALLOWED_CLIPPY_ALLOWS {
        let count = observed.get(rel).copied().unwrap_or(0);
        assert_eq!(
            count, expected,
            "allowlist entry for {rel} expected {expected} #[allow(clippy::...)] hit(s), saw {count}; remove or tighten ALLOWED_CLIPPY_ALLOWS"
        );
    }

    assert!(
        bare_allows.is_empty(),
        "every #[allow(...)] must carry a `reason = \"...\"`:\n{}",
        bare_allows.join("\n")
    );
    assert!(
        clippy_violations.is_empty(),
        "use #[expect(clippy::..., reason = \"...\")] instead of #[allow(clippy::...)]:\n{}",
        clippy_violations.join("\n")
    );
}

#[test]
fn scanner_enforces_reason_and_clippy_allow_rules() {
    let sample = r##"
// #[allow(dead_code)] in comment
const S: &str = "#[allow(clippy::unwrap_used)]";

#[allow(dead_code)]
fn bare() {}

#[allow(clippy::unwrap_used, reason = "should be expect")]
fn bad_clippy() {}

#[allow(clippy::allow_attributes, clippy::expect_used, reason = "still clippy")]
fn bad_wrapped_clippy() {}

#[allow(clippy::allow_attributes, deprecated, reason = "platform FFI")]
fn ok_rustc_lint() {}

#[expect(clippy::unwrap_used, reason = "verified")]
fn ok_expect() {}

#[cfg(test)]
mod tests {
    #[allow(clippy::unwrap_used)]
    fn ok_in_test() {}
}
"##;
    let attrs = find_allow_attrs(&code_only(sample));
    assert_eq!(
        attrs,
        vec![
            AllowAttr {
                line: 5,
                has_reason: false,
                clippy_lints: vec![],
            },
            AllowAttr {
                line: 8,
                has_reason: true,
                clippy_lints: vec!["clippy::unwrap_used".to_owned()],
            },
            AllowAttr {
                line: 11,
                has_reason: true,
                clippy_lints: vec!["clippy::expect_used".to_owned()],
            },
            AllowAttr {
                line: 14,
                has_reason: true,
                clippy_lints: vec![],
            },
        ]
    );
}
