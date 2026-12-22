use crate::users::password::{hash_password, verify_against_dummy, verify_password};

#[test]
fn hash_is_not_the_password_and_verifies() {
    let hash = hash_password("s3cret").unwrap();
    assert_ne!(hash, "s3cret");
    assert!(hash.starts_with("$argon2id$"));
    assert!(verify_password("s3cret", &hash));
}

#[test]
fn wrong_password_fails() {
    let hash = hash_password("s3cret").unwrap();
    assert!(!verify_password("S3cret", &hash));
}

#[test]
fn same_password_gets_a_different_salt() {
    assert_ne!(
        hash_password("s3cret").unwrap(),
        hash_password("s3cret").unwrap()
    );
}

#[test]
fn legacy_plaintext_value_never_verifies() {
    assert!(!verify_password("test", "test"));
}

#[test]
fn dummy_verification_is_always_false() {
    assert!(!verify_against_dummy("dummy-password"));
}
