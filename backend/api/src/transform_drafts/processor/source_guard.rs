/// Identifiers creator source may not use anywhere outside comments and
/// string literals. Each one lets compile-time code read an arbitrary file
/// from the server's filesystem, whose contents then end up in compiler
/// errors (echoed back to the user) or baked into the published binary:
///
/// - `include`, `include_str`, `include_bytes`: the file-inclusion macros,
///   including `use std::include_str as x;` aliases, which still name them.
/// - `path`: the `#[path = "..."] mod x;` attribute, which parses any file as
///   a module. Banned as a bare identifier, not just after `#[`, because
///   `macro_rules!` and `cfg_attr` can build the attribute from separate
///   tokens.
///
/// This is defense in depth, not the sandbox. A denylist can't be complete,
/// so compiles also run as a separate unprivileged user that can't read the
/// API process's environment or files (`BuildJobConfig::compile_user`).
const FORBIDDEN_IDENTIFIERS: &[&str] = &["include", "include_str", "include_bytes", "path"];

/// Rejects creator source that names any `FORBIDDEN_IDENTIFIERS`. Runs before
/// anything is written to disk or handed to cargo.
pub fn reject_filesystem_access(source_code: &str) -> Result<(), String> {
    let mut found: Vec<&str> = code_identifiers(source_code)
        .into_iter()
        .filter_map(|ident| {
            FORBIDDEN_IDENTIFIERS
                .iter()
                .find(|forbidden| **forbidden == ident)
                .copied()
        })
        .collect();
    if found.is_empty() {
        return Ok(());
    }
    found.sort_unstable();
    found.dedup();
    Err(format!(
        "transform source may not use `{}`: transforms can't read files at compile time \
         (this also rules out naming anything `path`)",
        found.join("`, `")
    ))
}

/// Every identifier in `source` that sits in code rather than in a comment or
/// a string/char literal, with any `r#` raw prefix removed. A lexing
/// mistake here should only ever cause a false rejection: anything this
/// can't classify is scanned as code.
fn code_identifiers(source: &str) -> Vec<String> {
    let chars: Vec<char> = source.chars().collect();
    let mut identifiers = Vec::new();
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();

        if c == '/' && next == Some('/') {
            i = skip_line_comment(&chars, i);
        } else if c == '/' && next == Some('*') {
            i = skip_block_comment(&chars, i);
        } else if c == '"' {
            i = skip_quoted(&chars, i, '"');
        } else if c == '\'' {
            i = skip_char_or_lifetime(&chars, i);
        } else if is_ident_start(c) {
            let start = i;
            while i < chars.len() && is_ident_continue(chars[i]) {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            match raw_string_hashes(&word, &chars, i) {
                Some(hashes) => i = skip_raw_string(&chars, i, hashes),
                None if (word == "r") && chars.get(i) == Some(&'#') => {
                    // Raw identifier `r#name`: record `name`.
                    i += 1;
                    let start = i;
                    while i < chars.len() && is_ident_continue(chars[i]) {
                        i += 1;
                    }
                    identifiers.push(chars[start..i].iter().collect());
                }
                None => identifiers.push(word),
            }
        } else {
            i += 1;
        }
    }

    identifiers
}

fn is_ident_start(c: char) -> bool {
    c == '_' || c.is_alphabetic()
}

fn is_ident_continue(c: char) -> bool {
    c == '_' || c.is_alphanumeric()
}

fn skip_line_comment(chars: &[char], start: usize) -> usize {
    let mut i = start;
    while i < chars.len() && chars[i] != '\n' {
        i += 1;
    }
    i
}

/// Block comments nest in Rust.
fn skip_block_comment(chars: &[char], start: usize) -> usize {
    let mut depth = 0usize;
    let mut i = start;
    while i < chars.len() {
        match (chars[i], chars.get(i + 1).copied()) {
            ('/', Some('*')) => {
                depth += 1;
                i += 2;
            }
            ('*', Some('/')) => {
                depth -= 1;
                i += 2;
                if depth == 0 {
                    return i;
                }
            }
            _ => i += 1,
        }
    }
    i
}

/// Skips a `"`-delimited literal starting at `start`, honoring `\` escapes.
fn skip_quoted(chars: &[char], start: usize, quote: char) -> usize {
    let mut i = start + 1;
    while i < chars.len() {
        match chars[i] {
            '\\' => i += 2,
            c if c == quote => return i + 1,
            _ => i += 1,
        }
    }
    i
}

/// `'x'` and `'\n'` are char literals; `'a` (no closing quote right after one
/// char) is a lifetime or label, whose name is just scanned as code.
fn skip_char_or_lifetime(chars: &[char], start: usize) -> usize {
    match (chars.get(start + 1), chars.get(start + 2)) {
        (Some('\\'), _) => skip_quoted(chars, start, '\''),
        (Some(_), Some('\'')) => start + 3,
        _ => start + 1,
    }
}

/// If `word` (ending just before `after`) is a raw-string prefix (`r`, `br`,
/// `cr`) followed by `#*"`, returns how many `#`s delimit it.
fn raw_string_hashes(word: &str, chars: &[char], after: usize) -> Option<usize> {
    if !matches!(word, "r" | "br" | "cr") {
        return None;
    }
    let mut hashes = 0;
    while chars.get(after + hashes) == Some(&'#') {
        hashes += 1;
    }
    match chars.get(after + hashes) {
        Some('"') => Some(hashes),
        _ => None,
    }
}

/// Skips past a raw string whose opening `#*"` begins at `start`.
fn skip_raw_string(chars: &[char], start: usize, hashes: usize) -> usize {
    let mut i = start + hashes + 1;
    while i < chars.len() {
        if chars[i] == '"' && (1..=hashes).all(|h| chars.get(i + h) == Some(&'#')) {
            return i + 1 + hashes;
        }
        i += 1;
    }
    i
}

#[cfg(test)]
#[path = "source_guard_tests.rs"]
mod tests;
