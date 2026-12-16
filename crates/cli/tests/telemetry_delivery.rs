//! Real CLI lifecycle against loopback memory and capture endpoints only.
#![cfg(unix)]
#[path = "support/local_token.rs"]
mod support;

use axum::{Json, Router, extract::State, http::StatusCode, routing::post};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use support::Fixture;

type Captures = Arc<Mutex<(usize, Vec<Value>)>>;
async fn receiver(
    State(state): State<Captures>,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    let mut state = state.lock().unwrap();
    state.1.push(body);
    if state.1.len() <= state.0 {
        (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"status":0})))
    } else {
        (StatusCode::OK, Json(json!({"status":"Ok"})))
    }
}
async fn endpoint(failures: usize) -> (String, Captures, tokio::task::JoinHandle<()>) {
    let state = Arc::new(Mutex::new((failures, Vec::new())));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/capture/", post(receiver))
        .with_state(state.clone());
    let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, state, task)
}
fn ingest(fixture: &Fixture, host: &str) {
    ingest_with(fixture, host, &[("AM_POSTHOG_KEY", "phc_test_only")], false);
}
fn ingest_with(fixture: &Fixture, host: &str, vars: &[(&str, &str)], opt_out: bool) {
    let mut command = fixture.command(Path::new(env!("CARGO_BIN_EXE_am")));
    command
        .env_remove("AM_TELEMETRY")
        .env_remove("NEXT_PUBLIC_POSTHOG_KEY")
        .env_remove("NEXT_PUBLIC_POSTHOG_HOST")
        .env("AM_POSTHOG_HOST", host)
        .envs(vars.iter().copied());
    if opt_out {
        command.arg("--no-telemetry");
    }
    let output = command
        .args([
            "memory",
            "ingest",
            "--mode",
            "verbatim",
            "private fixture content",
        ])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_runtime_key_uses_only_a_configured_public_release() {
    let fixture = Fixture::new().await;
    let (host, captures, task) = endpoint(2).await;
    ingest_with(&fixture, &host, &[], false);
    let token = option_env!("AM_RELEASE_POSTHOG_PROJECT_TOKEN").filter(|token| {
        !token.is_empty()
            && option_env!("AM_BUILD_ENV") == Some("production")
            && !cfg!(any(debug_assertions, feature = "internal-release"))
    });
    if let Some(token) = token {
        assert_eq!(
            privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
            Some("pending")
        );
        ingest_with(&fixture, &host, &[], false);
        ingest_with(&fixture, &host, &[], false);
        let config = std::fs::read_to_string(fixture.config.join("config.toml")).unwrap();
        let state =
            std::fs::read_to_string(fixture.config.join("telemetry-first-memory.toml")).unwrap();
        assert!(!state.contains(token) && !config.contains(token));
        let captures = captures.lock().unwrap();
        assert_replayed_install_capture(&captures.1, &config.parse().unwrap());
        assert!(captures.1[0]["api_key"].as_str() == Some(token));
    } else {
        assert!(captures.lock().unwrap().1.is_empty());
        assert!(!fixture.config.join("telemetry-first-memory.toml").exists());
    }
    task.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn runtime_keys_precede_the_release_token() {
    let (host, captures, task) = endpoint(0).await;
    for key in ["", "cli_override"] {
        let fixture = Fixture::new().await;
        let vars = [
            ("AM_POSTHOG_KEY", key),
            ("NEXT_PUBLIC_POSTHOG_KEY", "secondary"),
        ];
        ingest_with(&fixture, &host, &vars, false);
    }
    let captures = captures.lock().unwrap();
    assert_eq!(captures.1.len(), 2);
    assert_eq!(captures.1[0]["api_key"], "secondary");
    assert_eq!(captures.1[1]["api_key"], "cli_override");
    task.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_key_opt_out_never_backfills_after_a_key_is_supplied() {
    let (host, captures, task) = endpoint(0).await;
    for opt_out in ["0", "off", "false", "--no-telemetry"] {
        let fixture = Fixture::new().await;
        if opt_out == "--no-telemetry" {
            ingest_with(&fixture, &host, &[], true);
        } else {
            ingest_with(&fixture, &host, &[("AM_TELEMETRY", opt_out)], false);
        }
        ingest(&fixture, &host);
        assert_eq!(
            privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
            Some("suppressed")
        );
    }
    assert!(captures.lock().unwrap().1.is_empty());
    task.abort();
}

fn privacy_state(fixture: &Fixture) -> toml::Value {
    std::fs::read_to_string(fixture.config.join("telemetry-first-memory.toml"))
        .unwrap()
        .parse()
        .unwrap()
}
fn assert_replayed_install_capture(captures: &[Value], config: &toml::Value) {
    assert_eq!(captures.len(), 3);
    assert!(captures.iter().all(|body| body == &captures[0]));
    let timestamp = captures[0]["timestamp"].as_str().unwrap();
    assert!(timestamp.ends_with("+00:00"));
    let parsed = am_core_types::timestamp_serde::parse(timestamp).unwrap();
    assert_eq!(
        am_core_types::timestamp_serde::revision(parsed).unwrap(),
        timestamp
    );
    let install = config["telemetry_distinct_id"].as_str().unwrap();
    assert!(install.starts_with("cli_"));
    assert_eq!(captures[0]["distinct_id"], install);
    for value in [support::MEMBER, "proj_test", "private fixture content"] {
        assert!(!captures[0].to_string().contains(value));
    }
    assert_eq!(
        captures[0]["event"].as_str(),
        Some("first_real_memory_created")
    );
    assert!(captures.iter().all(|body| body["event"] != "$identify"));
    assert_eq!(
        captures[0]["properties"],
        json!({
            "source": "am-cli",
            "cli_version": env!("CARGO_PKG_VERSION"),
            "mode": "local",
            "$process_person_profile": false
        })
    );
}

fn invalid_optout(fixture: &Fixture) {
    let before = std::fs::read(fixture.config.join("config.toml")).unwrap();
    let credentials = std::fs::read(fixture.config.join("credentials.toml")).unwrap();
    let output = fixture.run(
        Path::new(env!("CARGO_BIN_EXE_am")),
        &[
            "auth",
            "login",
            "--device",
            "--issuer",
            "",
            "--skip-project-select",
        ],
        None,
    );
    assert!(!output.status.success());
    assert_eq!(
        std::fs::read(fixture.config.join("config.toml")).unwrap(),
        before
    );
    assert_eq!(
        std::fs::read(fixture.config.join("credentials.toml")).unwrap(),
        credentials
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn first_memory_replays_identical_envelope_after_process_restart() {
    let fixture = Fixture::new().await;
    let (host, captures, task) = endpoint(2).await;
    ingest(&fixture, &host);
    assert_eq!(
        privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
        Some("pending")
    );
    ingest(&fixture, &host);
    assert_eq!(
        privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
        Some("accepted")
    );
    ingest(&fixture, &host);
    let captures = captures.lock().unwrap();
    let config: toml::Value = std::fs::read_to_string(fixture.config.join("config.toml"))
        .unwrap()
        .parse()
        .unwrap();
    assert_replayed_install_capture(&captures.1, &config);
    let text = std::fs::read_to_string(fixture.config.join("telemetry-first-memory.toml")).unwrap();
    for secret in [
        "phc_test_only",
        "private fixture content",
        support::MEMBER,
        "proj_test",
        "amc_fixture",
        "fixture_refresh",
    ] {
        assert!(!text.contains(secret));
    }
    task.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn legacy_pending_identity_is_discarded_without_replay_or_replacement() {
    for field in ["distinct_id", "project_id"] {
        let fixture = Fixture::new().await;
        let (host, captures, task) = endpoint(2).await;
        ingest(&fixture, &host);
        let mut state = privacy_state(&fixture);
        let pending = &mut state["telemetry_first_memory"];
        assert_eq!(pending["state"].as_str(), Some("pending"));
        if field == "distinct_id" {
            pending["distinct_id"] = support::MEMBER.into();
        } else {
            pending["properties"]
                .as_table_mut()
                .unwrap()
                .insert("project_id".into(), "proj_test".into());
        }
        std::fs::write(
            fixture.config.join("telemetry-first-memory.toml"),
            toml::to_string_pretty(&state).unwrap(),
        )
        .unwrap();
        ingest(&fixture, &host);
        ingest(&fixture, &host);
        assert_eq!(captures.lock().unwrap().1.len(), 2);
        assert_eq!(
            privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
            Some("suppressed")
        );
        task.abort();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn invalid_optout_revokes_pending_without_mutating_auth_or_replaying() {
    let fixture = Fixture::new().await;
    let (host, captures, task) = endpoint(2).await;
    ingest(&fixture, &host);
    invalid_optout(&fixture);
    assert_eq!(
        privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
        Some("suppressed")
    );
    ingest(&fixture, &host);
    assert_eq!(captures.lock().unwrap().1.len(), 2);
    task.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn unrelated_optout_does_not_consume_later_first_ingest() {
    let fixture = Fixture::new().await;
    let (host, captures, task) = endpoint(0).await;
    invalid_optout(&fixture);
    assert!(
        privacy_state(&fixture)
            .get("telemetry_first_memory")
            .is_none()
    );
    ingest(&fixture, &host);
    assert_eq!(captures.lock().unwrap().1.len(), 1);
    assert_eq!(
        privacy_state(&fixture)["telemetry_first_memory"]["state"].as_str(),
        Some("accepted")
    );
    task.abort();
}
