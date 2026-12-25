use super::PiRpcSessionHandle;
use crate::pi_attachments::prompt_images_from_temp_files;
use pivan_domain::pi_history::attachments::{prompt_with_file_sources, PiRpcPromptImageInput};
use pivan_domain::pi_history::prompt_context::prompt_with_message_likes;
use serde_json::{Map, Value};

impl PiRpcSessionHandle {
    pub(crate) fn strict_tool_boundary(&self) -> bool {
        self.tool_boundary_guard
            .as_ref()
            .is_some_and(|guard| guard.lock().map_or(true, |guard| guard.is_strict()))
    }

    pub(crate) fn send_prompt(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
    ) -> Result<(), String> {
        self.send_prompt_with_id(message, images, None, None)
    }

    pub(crate) fn send_prompt_with_id(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
        request_id: Option<&str>,
        streaming_behavior: Option<&str>,
    ) -> Result<(), String> {
        self.send_prompt_with_attachments(message, images, &[], request_id, streaming_behavior, &[])
    }

    pub(crate) fn send_prompt_with_attachments(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
        attachment_ids: &[String],
        request_id: Option<&str>,
        streaming_behavior: Option<&str>,
        liked_excerpts: &[String],
    ) -> Result<(), String> {
        let (mut payload, dropped_batch) = if attachment_ids.is_empty() {
            (self.prompt_without_drops(message, images)?, None)
        } else {
            let id = request_id
                .filter(|id| !id.is_empty() && id.len() <= 128)
                .ok_or("Missing attachment submission identity")?;
            let files = self.chat_files.current()?.clone();
            let mut dropped = files.prepare(attachment_ids)?;
            if !dropped.files.is_empty() && self.strict_tool_boundary() {
                return Err("The strict tool boundary cannot read local file copies".into());
            }
            let mut payload =
                self.prompt_images
                    .prepare_prompt(message, images, Some(&mut dropped))?;
            let text = prompt_with_file_sources(prompt_text(&payload)?, &dropped.files)?;
            payload.insert("message".into(), Value::String(text));
            (payload, Some((id, files, dropped)))
        };
        if !liked_excerpts.is_empty() {
            let text = prompt_with_message_likes(prompt_text(&payload)?.into(), liked_excerpts)?;
            payload.insert("message".into(), Value::String(text));
        }
        if let Some((id, files, dropped)) = dropped_batch {
            files.retain(id, prompt_text(&payload)?, dropped)?;
        }
        if let Some(id) = request_id {
            payload.insert("id".into(), Value::String(id.into()));
        }
        if let Some(behavior) = streaming_behavior {
            payload.insert("streamingBehavior".into(), Value::String(behavior.into()));
        }
        self.send_raw(&Value::Object(payload).to_string())
    }

    fn prompt_without_drops(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
    ) -> Result<Map<String, Value>, String> {
        let mut payload = Map::from_iter([
            ("type".into(), Value::String("prompt".into())),
            ("message".into(), Value::String(message.into())),
        ]);
        if images.is_empty() {
            return Ok(payload);
        }
        let guided_refs_match = self.guided_images.as_ref().is_some_and(|owned| {
            owned.manifest().len() == images.len()
                && owned.manifest().iter().zip(images).all(|(staged, input)| {
                    staged.temp_path == input.temp_path && staged.mime_type == input.mime_type
                })
        });
        if guided_refs_match {
            payload.insert(
                "images".into(),
                Value::Array(prompt_images_from_temp_files(images)?),
            );
            Ok(payload)
        } else {
            self.prompt_images.prepare_prompt(message, images, None)
        }
    }
}

fn prompt_text(payload: &Map<String, Value>) -> Result<&str, String> {
    payload
        .get("message")
        .and_then(Value::as_str)
        .ok_or_else(|| "Invalid Pi prompt".into())
}
