// Its own integration-test process: no other test can consume the global
// once-per-field diagnostics before the null and privacy assertions exercise them.
use serde_json::json;
use threadbear_core::{
    inbox::{ThreadList, ThreadSummary},
    logins::RunnerLogins,
};

#[test]
fn decode_diagnostics_report_real_paths_without_values_or_map_keys() {
    static MESSAGES: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
    threadbear_core::wire::set_logger(|message| MESSAGES.lock().unwrap().push(message.to_owned()));

    // Must run BEFORE any malformed-field decode below: `wire::REPORTED`
    // deduplicates diagnostics per callsite, so checking explicit `null` after
    // a malformed decode on the same field would silently mask a regression.
    {
        MESSAGES.lock().unwrap().clear();
        let mut null_summary = serde_json::Map::new();
        null_summary.insert("id".into(), serde_json::Value::String("t-nulls".into()));
        for key in [
            "model",
            "modelInUse",
            "poolId",
            "effort",
            "effortInUse",
            "outside",
            "outsideAt",
            "contextTokens",
            "contextWindow",
            "costUsd",
            "needs",
            "asks",
            "asksSeq",
            "asksAfterJobs",
            "pendingReviews",
            "updatedAt",
            "snoozedUntil",
            "snoozedUntilRestart",
            "snoozedUntilRelease",
            "wakeWhen",
            "waitingOn",
            "awaitingAppRestart",
            "awaitingRuns",
            "awaitingApp",
            "woke",
            "starredAt",
            "coordinatorProjectId",
            "archivedAt",
            "quietlyArchived",
            "waitingForRoom",
            "waitingForNetwork",
            "background",
            "subagents",
            "looseEnds",
            "projects",
            "startedBy",
            "detached",
            "schedule",
            "moving",
            "asked",
            "waitState",
            "keywords",
            "panels",
            "actions",
            "patches",
            "hooks",
            "highlightsAt",
            "worktree",
            "onOldRunner",
            "share",
            "createdAt",
            "sample",
            "panelRequest",
        ] {
            null_summary.insert(key.into(), serde_json::Value::Null);
        }
        let summary: ThreadSummary =
            serde_json::from_value(serde_json::Value::Object(null_summary)).unwrap();
        assert_eq!(summary.id, "t-nulls");
        assert_eq!(summary.context_tokens, None);
        assert_eq!(summary.context_window, None);
        assert_eq!(summary.asks, None);
        assert_eq!(summary.asks_seq, None);
        assert_eq!(summary.pending_reviews, None);
        assert_eq!(summary.projects, None);
        assert_eq!(summary.outside, None);
        assert_eq!(summary.panel_request, None);
        let messages = MESSAGES.lock().unwrap();
        assert!(
            messages.is_empty(),
            "explicit JSON null on optional ThreadSummary fields must emit zero diagnostics: {messages:?}"
        );
    }

    let expect_message = |kind: &str, decode: fn()| {
        MESSAGES.lock().unwrap().clear();
        decode();
        let messages = MESSAGES.lock().unwrap();
        assert!(
            messages.iter().any(|m| m.contains(kind)),
            "{kind} path must actually report: {messages:?}"
        );
        assert!(
            messages
                .iter()
                .all(|m| !m.contains("PRIVATE SENTINEL") && !m.contains("PRIVATE_KEY_SENTINEL")),
            "diagnostics must never leak values or object keys: {messages:?}"
        );
    };
    expect_message("dropped invalid field (core::option::Option<i64>)", || {
        let _: ThreadSummary =
            serde_json::from_value(json!({"id":"t", "contextTokens":"PRIVATE SENTINEL"})).unwrap();
    });
    expect_message("dropped invalid field (core::option::Option<i64>)", || {
        let _: ThreadSummary =
            serde_json::from_value(json!({"id":"t", "contextWindow":{"PRIVATE_KEY_SENTINEL":42}}))
                .unwrap();
    });
    expect_message("optional list field", || {
        let _: ThreadSummary =
            serde_json::from_value(json!({"id":"t", "asks":{"PRIVATE_KEY_SENTINEL":42}})).unwrap();
    });
    expect_message("integer field", || {
        let _: ThreadSummary =
            serde_json::from_value(json!({"id":"t", "asksSeq":{"PRIVATE_KEY_SENTINEL":42}}))
                .unwrap();
    });
    expect_message("thread list entry", || {
        let _ = ThreadList::decode(&json!({"threads":[{"id":{"PRIVATE SENTINEL":42}}]}));
    });
    expect_message("map entry", || {
        let _ =
            RunnerLogins::from_hello(&json!({"defaults":{"models":{"PRIVATE SENTINEL":false}}}));
    });
    expect_message("map entry", || {
        let _ =
            RunnerLogins::from_hello(&json!({"defaults":{"efforts":{"PRIVATE_KEY_SENTINEL":42}}}));
    });
    expect_message("event payload", || {
        let event = threadbear_core::reducer::Event::decode(
            &json!({"seq":"17", "type":"plan.proposed", "text":"PRIVATE SENTINEL", "plan":42}),
        )
        .unwrap();
        assert_eq!(event.seq, 17);
        assert_eq!(
            event.payload,
            threadbear_core::reducer::EventPayload::Unknown
        );
    });
    #[derive(serde::Deserialize)]
    struct Probe {
        #[serde(deserialize_with = "threadbear_core::wire::field")]
        _number: Option<i128>,
        #[serde(deserialize_with = "threadbear_core::wire::field")]
        _other: Option<i128>,
    }
    MESSAGES.lock().unwrap().clear();
    for _ in 0..20 {
        let _: Probe = serde_json::from_value(
            json!({"_number":"PRIVATE SENTINEL", "_other":{"PRIVATE_KEY_SENTINEL":42}}),
        )
        .unwrap();
    }
    let messages = MESSAGES.lock().unwrap();
    assert_eq!(
        messages.len(),
        2,
        "each field reports separately, repeated decoding logs only once"
    );
    assert!(messages.iter().all(|m| m.contains("i128")
        && m.contains("wire_diagnostics.rs:")
        && !m.contains("PRIVATE SENTINEL")
        && !m.contains("PRIVATE_KEY_SENTINEL")));
}
