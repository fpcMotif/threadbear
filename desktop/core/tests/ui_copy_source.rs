// UI copy stays plain: no em dashes (`—` / `\u{2014}`) in user-visible strings
// across `desktop/{gpui,core,dock}/src`, and no `eyebrow` or `kicker` UI
// copy/style identifiers in `desktop/gpui/src`. Comments and `#[cfg(test)]`
// modules are ignored.
use std::path::{Path, PathBuf};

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

struct Lexed {
    /// Non-comment, non-string, non-char Rust code (with `#[cfg(test)]`
    /// modules dropped).
    code: String,
    /// `(1-based line, raw literal contents without outer quotes)` for every
    /// string literal in non-test code.
    strings: Vec<(usize, String)>,
}

fn strip_test_modules_offset(code: &str) -> usize {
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
    cut
}

fn lex_non_test(text: &str) -> Lexed {
    let text = text.replace("\r\n", "\n");
    let b = text.as_bytes();
    let mut code = vec![b' '; b.len()];
    let mut strings_with_offsets: Vec<(usize, usize, String)> = Vec::new();
    let mut i = 0;
    let mut line = 1usize;

    while i < b.len() {
        let c = b[i];
        if c == b'\n' {
            code[i] = b'\n';
            line += 1;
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
                        code[i] = b'\n';
                        line += 1;
                    }
                    i += 1;
                }
            }
        } else if (c == b'r' || ((c == b'b' || c == b'c') && b.get(i + 1) == Some(&b'r')))
            && (i == 0 || !is_ident_byte(b[i - 1]))
        {
            let start_offset = i;
            let start_line = line;
            let r_pos = if c == b'r' { i } else { i + 1 };
            let mut j = r_pos + 1;
            let mut hashes = 0usize;
            while b.get(j) == Some(&b'#') {
                hashes += 1;
                j += 1;
            }
            if b.get(j) != Some(&b'"') {
                code[i] = c;
                i += 1;
                continue;
            }
            let content_start = j + 1;
            j = content_start;
            let mut content_end = b.len();
            while j < b.len() {
                if b[j] == b'"'
                    && b[j + 1..]
                        .iter()
                        .take(hashes)
                        .filter(|&&h| h == b'#')
                        .count()
                        == hashes
                {
                    content_end = j;
                    j += 1 + hashes;
                    break;
                }
                if b[j] == b'\n' {
                    code[j] = b'\n';
                    line += 1;
                }
                j += 1;
            }
            strings_with_offsets.push((
                start_offset,
                start_line,
                text[content_start..content_end].to_owned(),
            ));
            i = j;
        } else if c == b'"' {
            let start_offset = i;
            let start_line = line;
            let content_start = i + 1;
            i += 1;
            let mut content_end = b.len();
            while i < b.len() {
                if b[i] == b'\\' {
                    if b.get(i + 1) == Some(&b'\n') {
                        code[i + 1] = b'\n';
                        line += 1;
                    }
                    i = (i + 2).min(b.len());
                    continue;
                }
                if b[i] == b'"' {
                    content_end = i;
                    i += 1;
                    break;
                }
                if b[i] == b'\n' {
                    code[i] = b'\n';
                    line += 1;
                }
                i += 1;
            }
            strings_with_offsets.push((
                start_offset,
                start_line,
                text[content_start..content_end].to_owned(),
            ));
        } else if c == b'\'' {
            if b.get(i + 1) == Some(&b'\\') {
                let mut j = i + 2;
                while j < b.len() && b[j] != b'\'' {
                    if b[j] == b'\n' {
                        code[j] = b'\n';
                        line += 1;
                    }
                    j += 1;
                }
                i = (j + 1).min(b.len());
            } else if b.get(i + 2) == Some(&b'\'') {
                i += 3;
            } else {
                code[i] = c;
                i += 1;
            }
        } else {
            code[i] = c;
            i += 1;
        }
    }

    let code_str = String::from_utf8(code).unwrap_or_default();
    let cut = strip_test_modules_offset(&code_str);
    let strings = strings_with_offsets
        .into_iter()
        .filter(|(offset, _, _)| *offset < cut)
        .map(|(_, ln, s)| (ln, s))
        .collect();
    Lexed {
        code: code_str[..cut].to_owned(),
        strings,
    }
}

fn contains_em_dash(literal: &str) -> bool {
    if literal.contains('\u{2014}') {
        return true;
    }
    let lower = literal.to_ascii_lowercase();
    lower.contains("\\u{2014}") || lower.contains("\\u2014")
}

fn em_dash_violations(text: &str, rel: &str) -> Vec<String> {
    let lexed = lex_non_test(text);
    let mut found = Vec::new();
    for (line, lit) in lexed.strings {
        if contains_em_dash(&lit) {
            let preview: String = lit.chars().take(80).collect();
            found.push(format!("{rel}:{line}: \"{preview}\""));
        }
    }
    found
}

fn eyebrow_or_kicker_idents(text: &str, rel: &str) -> Vec<String> {
    let lexed = lex_non_test(text);
    let b = lexed.code.as_bytes();
    let mut found = Vec::new();
    let mut i = 0;
    let mut line = 1usize;
    while i < b.len() {
        if b[i] == b'\n' {
            line += 1;
            i += 1;
        } else if b[i].is_ascii_alphabetic() || b[i] == b'_' {
            let start = i;
            while i < b.len() && is_ident_byte(b[i]) {
                i += 1;
            }
            let ident = &lexed.code[start..i];
            let lower = ident.to_ascii_lowercase();
            if lower.contains("eyebrow") || lower.contains("kicker") {
                found.push(format!("{rel}:{line}: {ident}"));
            }
        } else {
            i += 1;
        }
    }
    found
}

#[test]
fn no_em_dashes_in_non_test_string_literals() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_owned();
    let mut files = Vec::new();
    for sub in ["gpui/src", "core/src", "dock/src"] {
        rust_files(&desktop.join(sub), &mut files);
    }
    files.sort();
    assert!(
        files.len() > 100,
        "only {} Rust files found, so this test isn't scanning desktop/{{gpui,core,dock}}/src",
        files.len()
    );
    let mut found = Vec::new();
    for file in files.iter().filter(|f| !is_test_file(f)) {
        let rel = file
            .strip_prefix(&desktop)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let text = std::fs::read_to_string(file).unwrap();
        found.extend(em_dash_violations(&text, &rel));
    }
    assert!(
        found.is_empty(),
        "UI copy must not use em dashes (use plain punctuation like a colon, comma, or separate sentence):\n{}",
        found.join("\n")
    );
}

#[test]
fn no_eyebrow_or_kicker_identifiers_in_gpui() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_owned();
    let mut files = Vec::new();
    rust_files(&desktop.join("gpui/src"), &mut files);
    files.sort();
    assert!(
        files.iter().any(|f| f.ends_with("gpui/src/style.rs")),
        "style.rs wasn't found, so this test isn't scanning desktop/gpui/src"
    );
    let mut found = Vec::new();
    for file in files.iter().filter(|f| !is_test_file(f)) {
        let rel = file
            .strip_prefix(&desktop)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let text = std::fs::read_to_string(file).unwrap();
        found.extend(eyebrow_or_kicker_idents(&text, &rel));
    }
    assert!(
        found.is_empty(),
        "UI copy must not use eyebrow or kicker labels/styles:\n{}",
        found.join("\n")
    );
}

#[test]
fn scanner_catches_em_dashes_and_eyebrow_kicker_and_ignores_comments_and_tests() {
    let sample = concat!(
        "// comment with — em dash and eyebrow kicker\n",
        "fn render() {\n",
        "    let ok = \"Plain words: no dashes\";\n",
        "    let bad1 = \"Hello — world\";\n",
        "    let bad2 = \"Hello \\u{2014} world\";\n",
        "    let section_eyebrow = \"Settings\";\n",
        "    let CardKicker = 1;\n",
        "}\n",
        "#[cfg(test)]\n",
        "mod tests {\n",
        "    fn ok_in_test() {\n",
        "        let _ = \"test — dash\";\n",
        "        let eyebrow_test = 1;\n",
        "    }\n",
        "}\n",
    );
    assert_eq!(
        em_dash_violations(sample, "f.rs"),
        vec![
            "f.rs:4: \"Hello \u{2014} world\"".to_owned(),
            "f.rs:5: \"Hello \\u{2014} world\"".to_owned(),
        ]
    );
    assert_eq!(
        eyebrow_or_kicker_idents(sample, "f.rs"),
        vec![
            "f.rs:6: section_eyebrow".to_owned(),
            "f.rs:7: CardKicker".to_owned(),
        ]
    );
}
