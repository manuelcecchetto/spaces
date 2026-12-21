//! The `brain` module scripts import: one function that forwards a request to the brain.
//!
//! It is deliberately this small. What the brain can do is defined in the brain, and the friendly wrappers live in
//! the app's own `lib/brain.js`, so neither a new brain method nor a new wrapper needs a new host.

use std::sync::Arc;

use gpui_shell::{HostError, HostModule, HostValue};
use serde_json::{Map, Number, Value};

use crate::brain::Brain;

const DECLARATIONS: &str = r#"
    /**
     * Sends one request to the brain and resolves with its result, or rejects with its error message.
     * Prefer the wrappers in `lib/brain.js`.
     */
    export function call(method: string, params?: Record<string, unknown>): Promise<any>;
"#;

pub fn to_json(value: &HostValue) -> Value {
    match value {
        HostValue::Null => Value::Null,
        HostValue::Bool(value) => Value::Bool(*value),
        // JavaScript has one number type; a whole one travels as an integer so JSON readers see `3`, not `3.0`.
        HostValue::Number(value) if value.fract() == 0.0 && value.abs() < 9.0e15 => Value::Number((*value as i64).into()),
        HostValue::Number(value) => Number::from_f64(*value).map_or(Value::Null, Value::Number),
        HostValue::Str(value) => Value::String(value.clone()),
        // Bytes go to the brain as an array of numbers, as `JSON.stringify` of a plain array would send them.
        HostValue::Bytes(bytes) => Value::Array(bytes.iter().map(|byte| Value::from(*byte)).collect()),
        HostValue::Array(items) => Value::Array(items.iter().map(to_json).collect()),
        HostValue::Object(fields) => {
            Value::Object(fields.iter().map(|(key, value)| (key.clone(), to_json(value))).collect::<Map<_, _>>())
        }
    }
}

pub fn from_json(value: Value) -> HostValue {
    match value {
        Value::Null => HostValue::Null,
        Value::Bool(value) => HostValue::Bool(value),
        Value::Number(value) => HostValue::Number(value.as_f64().unwrap_or(0.0)),
        Value::String(value) => HostValue::Str(value),
        Value::Array(items) => HostValue::Array(items.into_iter().map(from_json).collect()),
        Value::Object(fields) => HostValue::Object(fields.into_iter().map(|(key, value)| (key, from_json(value))).collect()),
    }
}

/// Registers the module. Without a brain (a check, or generating declarations) a call never resolves, which is what a
/// script sees while it waits for a value anyway.
pub fn export(brain: Option<Arc<Brain>>) {
    gpui_shell::export_module(module(brain)).expect("`brain` is not a reserved module name");
}

/// The module for one brain: each Spaces a window can show has its own (`sides.rs`), so a copy of one computer's app
/// only ever speaks to that computer.
pub fn module(brain: Option<Arc<Brain>>) -> HostModule {
    HostModule::new("brain").declarations(DECLARATIONS).async_function("call", move |arguments| {
        let method = arguments.string(0)?.to_owned();
        let params = arguments.get(1).map_or(Value::Null, to_json);
        // The app's `lib/page.js` says whether the bridge it ships with can be loaded from a scheme (`schemes`).
        let schemes = params["schemes"].as_bool().unwrap_or(false);
        let answer = brain.as_ref().map(|brain| brain.call(&method, params));
        // A window of another computer (a desktop client, a phone) shows that computer's pages through its own
        // sealed connection (`pages_proxy.rs`), at an address of its own.
        let proxied = brain.clone().filter(|brain| brain.away() && method == "pages.root");
        Ok(async move {
            match answer {
                Some(answer) => {
                    let mut value = answer.await.map_err(HostError::new)?;
                    if let Some(brain) = proxied {
                        // Never let the source's loopback address resolve against a different computer.
                        let root = value["root"].as_str().and_then(|root| crate::pages_proxy::local_root(&brain, root, schemes))
                            .ok_or_else(|| HostError::new("could not start this computer's page proxy"))?;
                        value["root"] = serde_json::Value::String(root);
                    }
                    Ok(from_json(value))
                }
                None => std::future::pending().await,
            }
        })
    })
}
