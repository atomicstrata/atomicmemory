//! Clerk subject for `first_real_memory_created`, or nothing when it is unknown.
//!
//! The capture distinct id is the Clerk `sub` only when the stored session is
//! bound to this profile's Cloud origin. Otherwise the caller keeps the
//! install id. This module does not emit `$identify`, `$set`, or any other
//! person event.

use crate::auth::claims::decode_id_token;
use crate::auth::origin::check_token_origin;
use crate::config::{OAuthTokens, ResolvedProfile, load_config};

/// Clerk `sub` for a profile whose stored session matches its Cloud origin.
///
/// `None` means the CLI cannot know the person, so the install id stays:
/// no stored session, the session is not bound to this origin or issuer,
/// the expected issuer cannot be resolved, or `sub` is missing.
pub(super) fn clerk_user_id(profile: &ResolvedProfile) -> Option<String> {
    let oauth = profile.oauth.as_ref()?;
    let config = load_config().ok()?;
    let (issuer, _) =
        crate::auth::clerk_oauth::resolve_oauth_pair(&config, &profile.base_url, None, None)
            .ok()?;
    subject_for_origin(oauth, &issuer, &profile.base_url)
}

/// `sub` after the origin check. A mismatch returns `None` without using `sub`.
pub(super) fn subject_for_origin(
    oauth: &OAuthTokens,
    expected_issuer: &str,
    target_base_url: &str,
) -> Option<String> {
    check_token_origin(
        oauth.api_origin.as_deref(),
        oauth.issuer.as_deref(),
        expected_issuer,
        target_base_url,
    )
    .ok()?;
    let claims = decode_id_token(&oauth.id_token).ok()?;
    let sub = claims.sub.trim();
    if sub.is_empty() {
        None
    } else {
        Some(sub.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;

    fn session(origin: &str, issuer: &str, payload_json: &str) -> OAuthTokens {
        let payload = URL_SAFE_NO_PAD.encode(payload_json.as_bytes());
        OAuthTokens {
            id_token: format!("hdr.{payload}.sig"),
            refresh_token: None,
            expires_at: None,
            issuer: Some(issuer.into()),
            api_origin: Some(origin.into()),
        }
    }

    #[test]
    fn authorized_session_returns_clerk_subject_only() {
        let origin = "https://api.atomicstrata.ai";
        let issuer = "https://clerk.atomicstrata.ai";
        let oauth = session(
            origin,
            issuer,
            r#"{"sub":"user_abc","email":"hidden@example.com"}"#,
        );
        assert_eq!(
            subject_for_origin(&oauth, issuer, origin).as_deref(),
            Some("user_abc")
        );
    }

    #[test]
    fn mismatched_origin_does_not_read_the_subject() {
        let oauth = session(
            "https://api.atomicstrata.ai",
            "https://clerk.atomicstrata.ai",
            r#"{"sub":"user_secret"}"#,
        );
        assert!(
            subject_for_origin(
                &oauth,
                "https://clerk.atomicstrata.ai",
                "https://api.dev.atomicstrata.ai",
            )
            .is_none()
        );
    }

    #[test]
    fn unbound_empty_or_undecodable_session_is_unknown() {
        let origin = "https://api.example.test";
        let mut oauth = session(origin, origin, r#"{"sub":"  "}"#);
        assert!(subject_for_origin(&oauth, origin, origin).is_none());
        oauth.api_origin = None;
        oauth.id_token = session(origin, origin, r#"{"sub":"user_abc"}"#).id_token;
        assert!(subject_for_origin(&oauth, origin, origin).is_none());
        oauth.api_origin = Some(origin.into());
        oauth.id_token = "not-a-jwt".into();
        assert!(subject_for_origin(&oauth, origin, origin).is_none());
    }
}
