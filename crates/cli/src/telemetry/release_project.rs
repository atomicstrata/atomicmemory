//! Optional public capture token for the first-memory milestone only.

// Validate at compile time so a malformed or personal key fails the build
// before it can ship. The diagnostic must never interpolate the input.
const PROJECT_TOKEN: Option<&str> = match option_env!("AM_BUILD_ENV") {
    Some(env)
        if matches!(env.as_bytes(), b"production")
            && !cfg!(any(debug_assertions, feature = "internal-release")) =>
    {
        match option_env!("AM_RELEASE_POSTHOG_PROJECT_TOKEN") {
            Some(token) if !token.is_empty() => {
                assert!(
                    public_project_token(token),
                    "expected a public PostHog project token"
                );
                Some(token)
            }
            _ => None,
        }
    }
    _ => None,
};

const fn public_project_token(token: &str) -> bool {
    let [b'p', b'h', b'c', b'_', suffix @ ..] = token.as_bytes() else {
        return false;
    };
    const MIN_SUFFIX_LENGTH: usize = 32;
    if suffix.len() < MIN_SUFFIX_LENGTH {
        return false;
    }
    let mut i = 0;
    while i < suffix.len() {
        if !suffix[i].is_ascii_alphanumeric() {
            return false;
        }
        i += 1;
    }
    true
}

// Do not send a signed-in event to an arbitrary host inherited from another
// app. Keep explicit loopback captures available for offline release checks.
fn permitted_host(host: &str) -> bool {
    let host = host.trim_end_matches('/');
    host == super::DEFAULT_POSTHOG_HOST
        || host
            .strip_prefix("http://127.0.0.1:")
            .is_some_and(|port| port.parse::<u16>().is_ok())
}

/// Use only after runtime keys have been checked and consent is established.
pub(super) fn first_memory_key(host: &str) -> Option<String> {
    PROJECT_TOKEN
        .filter(|_| permitted_host(host))
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_only_public_project_tokens() {
        let suffix = "a".repeat(40);
        assert!(public_project_token(&format!("phc_{suffix}")));
        for prefix in ["", "phx_", "phs_", " phc_", "phc_a\n", "phc_="] {
            assert!(!public_project_token(&format!("{prefix}{suffix}")));
        }
        assert!(!public_project_token("phc_short"));
    }

    #[test]
    fn release_token_cannot_follow_unrelated_host_overrides() {
        assert!(permitted_host(super::super::DEFAULT_POSTHOG_HOST));
        assert!(permitted_host("http://127.0.0.1:3141/"));
        for host in [
            "http://us.i.posthog.com",
            "https://us.i.posthog.com.example.test",
            "http://127.0.0.1:3141@example.test",
            "http://127.0.0.1:3141/redirect",
            "https://example.test",
        ] {
            assert!(!permitted_host(host));
        }
    }
}
