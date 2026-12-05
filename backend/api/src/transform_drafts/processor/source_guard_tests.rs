use super::reject_filesystem_access;

fn assert_rejected(source: &str) {
    assert!(
        reject_filesystem_access(source).is_err(),
        "should reject: {source}"
    );
}

fn assert_allowed(source: &str) {
    assert_eq!(
        reject_filesystem_access(source),
        Ok(()),
        "should allow: {source}"
    );
}

#[test]
fn rejects_file_inclusion_macros() {
    assert_rejected(r#"compile_error!(include_str!("/proc/1/environ"));"#);
    assert_rejected(r#"static B: &[u8] = include_bytes!("/etc/passwd");"#);
    assert_rejected(r#"include!("/etc/passwd");"#);
    assert_rejected(r#"const S: &str = std::include_str!("/proc/1/environ");"#);
}

#[test]
fn rejects_aliased_and_raw_identifier_forms() {
    assert_rejected("use core::include_str as read;");
    assert_rejected(r#"const S: &str = r#include_str!("/x");"#);
}

#[test]
fn rejects_path_attribute_however_it_is_built() {
    assert_rejected(r#"#[path = "/proc/1/environ"] mod leak;"#);
    assert_rejected(r#"# [ path = "/proc/1/environ" ] mod leak;"#);
    assert_rejected(r#"#[cfg_attr(all(), path = "/proc/1/environ")] mod leak;"#);
    assert_rejected(
        r#"macro_rules! m { ($a:ident) => { #[$a = "/proc/1/environ"] mod leak; } } m!(path);"#,
    );
}

#[test]
fn ignores_forbidden_words_in_comments_and_strings() {
    assert_allowed("// include_str! is not allowed here\nfn f() {}");
    assert_allowed("/* outer /* nested include */ still comment path */ fn f() {}");
    assert_allowed(r#"const S: &str = "include_str!(\"/etc/passwd\") and path";"#);
    assert_allowed(r###"const S: &str = r#"a "quoted" include path"#;"###);
    assert_allowed(r#"const B: &[u8] = b"path";"#);
    assert_allowed("const C: char = '\\''; const D: char = 'p';");
}

#[test]
fn lifetimes_do_not_hide_code_from_the_scan() {
    assert_rejected("fn f<'a>(x: &'a str) -> &'a str { include_str!(\"/x\") }");
}

#[test]
fn allows_ordinary_transform_source() {
    assert_allowed(
        r#"
use transform_sdk::{Transform, TransformMetadata, Params};

#[derive(Default)]
pub struct Gain;

impl Transform for Gain {
    fn process(&mut self, samples: &[&[f32]], _params: &Params<'_>) -> Vec<f32> {
        samples[0].iter().map(|s| s * 0.5).collect()
    }
    fn metadata() -> TransformMetadata {
        TransformMetadata { name: "Gain".to_string(), description: None, ports: vec![], params: vec![] }
    }
}

transform_sdk::export_transform!(Gain);
"#,
    );
}

#[test]
fn error_names_each_forbidden_identifier_once() {
    let err = reject_filesystem_access(
        "include_str!(\"a\"); include_str!(\"b\"); #[path = \"c\"] mod x;",
    )
    .unwrap_err();
    assert!(err.contains("`include_str`, `path`"), "{err}");
}
