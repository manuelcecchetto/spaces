//! `rich_text(parts)`: one paragraph whose parts differ in colour, weight or line (Spaces, PATCH.md "Grids and mixed text").

use std::ops::Range;

use gpui::{FontStyle, FontWeight, HighlightStyle, StrikethroughStyle, UnderlineStyle, px};
use serde_json::Value;

use crate::error::{Result, ShellError};
use crate::value::Bridged;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct RichText {
    pub(crate) text: String,
    /// Byte ranges of `text`, in order and apart, as `StyledText` wants them.
    pub(crate) highlights: Vec<(Range<usize>, HighlightStyle)>,
}

/// An unknown key is a typo that would otherwise draw nothing and say nothing.
const KEYS: &[&str] = &["text", "color", "weight", "italic", "underline", "strike", "background"];

/// The parts as the script's prelude sends them: a JSON array of strings and objects.
pub(crate) fn parse(parts: &str) -> Result<RichText> {
    let fail = |message: String| ShellError::runtime(format!("rich_text: {message}"));
    let parts: Vec<Value> = serde_json::from_str(parts).map_err(|error| fail(error.to_string()))?;
    let mut rich = RichText { text: String::new(), highlights: Vec::new() };
    for part in &parts {
        let fields = match part {
            Value::String(text) => {
                rich.text.push_str(text);
                continue;
            }
            Value::Object(fields) => fields,
            other => return Err(fail(format!("a part is a string or {{ text, … }}, got {other}"))),
        };
        if let Some(key) = fields.keys().find(|key| !KEYS.contains(&key.as_str())) {
            return Err(fail(format!("unknown key `{key}`; expected one of: {}", KEYS.join(", "))));
        }
        let Some(Value::String(text)) = fields.get("text") else {
            return Err(fail("a part needs `text`, a string".to_owned()));
        };
        let on = |name: &str| match fields.get(name) {
            None | Some(Value::Null) => Ok(false),
            Some(Value::Bool(on)) => Ok(*on),
            Some(_) => Err(fail(format!("`{name}` must be true or false"))),
        };
        let color = |name: &str| match fields.get(name) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(color)) => Bridged::Str(color.clone()).as_color().map(Some),
            Some(_) => Err(fail(format!("`{name}` must be a colour"))),
        };
        let mut style = HighlightStyle {
            color: color("color")?,
            background_color: color("background")?,
            ..HighlightStyle::default()
        };
        match fields.get("weight") {
            None | Some(Value::Null) => {}
            Some(weight) => {
                let weight = weight.as_f64().filter(|weight| (100. ..=900.).contains(weight));
                let weight = weight.ok_or_else(|| fail("`weight` must be a number from 100 to 900".to_owned()))?;
                style.font_weight = Some(FontWeight(weight as f32));
            }
        }
        if on("italic")? {
            style.font_style = Some(FontStyle::Italic);
        }
        if on("underline")? {
            style.underline = Some(UnderlineStyle { thickness: px(1.), color: style.color, wavy: false });
        }
        if on("strike")? {
            style.strikethrough = Some(StrikethroughStyle { thickness: px(1.), color: style.color });
        }
        let start = rich.text.len();
        rich.text.push_str(text);
        if !text.is_empty() && style != HighlightStyle::default() {
            rich.highlights.push((start..rich.text.len(), style));
        }
    }
    Ok(rich)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parts_become_byte_ranges_and_plain_ones_carry_no_style() {
        let rich = parse(r##"["Né ", {"text":"città","weight":600,"color":"#ff0000"}, {"text":" ok"}]"##).unwrap();
        assert_eq!(rich.text, "Né città ok");
        assert_eq!(rich.highlights.len(), 1);
        assert_eq!(&rich.text[rich.highlights[0].0.clone()], "città");
        assert_eq!(rich.highlights[0].1.font_weight, Some(FontWeight(600.)));
    }

    #[test]
    fn a_mistake_is_named() {
        for (parts, says) in [
            (r#"[{"text":"a","bold":true}]"#, "unknown key `bold`"),
            (r#"[{"weight":600}]"#, "needs `text`"),
            (r#"[{"text":"a","weight":1000}]"#, "from 100 to 900"),
            (r#"[4]"#, "a part is a string"),
        ] {
            let error = parse(parts).unwrap_err().to_string();
            assert!(error.contains(says), "{error}");
        }
    }
}
