// Cross-platform dictation using cpal (mic capture) + whisper-rs (local STT).
// No browser APIs, no Apple Speech framework, no entitlements.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

pub struct DictationManager {
    running: Arc<AtomicBool>,
    stream: Option<cpal::Stream>,
    audio_buffer: Arc<Mutex<Vec<f32>>>,
    ctx: Option<Arc<Mutex<WhisperContext>>>,
}

impl DictationManager {
    /// Set the loaded whisper context (called after preload)
    pub(crate) fn set_ctx(&mut self, ctx: Arc<Mutex<WhisperContext>>) {
        self.ctx = Some(ctx);
    }

    /// Check if model is loaded
    pub(crate) fn is_loaded(&self) -> bool {
        self.ctx.is_some()
    }
}

unsafe impl Send for DictationManager {}
unsafe impl Sync for DictationManager {}

impl Default for DictationManager {
    fn default() -> Self {
        DictationManager {
            running: Arc::new(AtomicBool::new(false)),
            stream: None,
            audio_buffer: Arc::new(Mutex::new(Vec::new())),
            ctx: None,
        }
    }
}

pub fn preload_model() -> Option<Arc<Mutex<WhisperContext>>> {
    // Load the model (no mutex needed)
    get_model_path().ok().and_then(|path| {
        WhisperContext::new_with_params(&path, WhisperContextParameters::default())
            .ok()
            .map(|ctx| Arc::new(Mutex::new(ctx)))
    })
}

pub fn start_dictation(m: &mut DictationManager, app: AppHandle) -> Result<(), String> {
    eprintln!(
        "[dictation] start_dictation called, running={}",
        m.running.load(Ordering::Relaxed)
    );

    if m.running.load(Ordering::Relaxed) {
        eprintln!("[dictation] already running, ignoring");
        return Ok(()); // silently ignore duplicate start
    }

    // Check if model is loaded
    if !m.is_loaded() {
        eprintln!("[dictation] model not loaded yet, please retry in a moment");
        return Err("Model is still loading, please retry in a moment".into());
    }

    eprintln!("[dictation] setting up cpal audio capture");
    // Set up cpal audio capture
    let host = cpal::default_host();
    let device = host.default_input_device().ok_or("No microphone found")?;

    eprintln!("[dictation] mic: {}", device.name().unwrap_or_default());

    let config = device
        .default_input_config()
        .map_err(|e| format!("Failed to get mic config: {}", e))?;
    eprintln!(
        "[dictation] mic config: {:?}, channels={}, sample_rate={}",
        config.sample_format(),
        config.channels(),
        config.sample_rate().0
    );

    let channels = config.channels() as usize;
    let sample_rate = config.sample_rate().0;

    let running = m.running.clone();
    let audio_buf = m.audio_buffer.clone();

    eprintln!("[dictation] building audio stream...");
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => {
            device.build_input_stream(
                &config.into(),
                move |data: &[f32], _: &cpal::InputCallbackInfo| {
                    if !running.load(Ordering::Relaxed) {
                        return;
                    }
                    let mut buf = match audio_buf.lock() {
                        Ok(g) => g,
                        Err(_) => {
                            // Mutex poisoned - skip this audio chunk
                            return;
                        }
                    };
                    for chunk in data.chunks(channels) {
                        buf.push(chunk[0]);
                    }
                },
                |err| eprintln!("Audio capture error: {}", err),
                None,
            )
        }
        _ => return Err("Unsupported sample format — expected F32".into()),
    }
    .map_err(|e| format!("Failed to open microphone: {}", e))?;

    eprintln!("[dictation] playing stream...");
    stream
        .play()
        .map_err(|e| format!("Failed to start audio: {}", e))?;
    eprintln!("[dictation] stream playing, spawning transcription thread...");

    m.stream = Some(stream);
    m.running.store(true, Ordering::Relaxed);

    // Spawn transcription thread
    let running_clone = m.running.clone();
    let audio_buf_clone = m.audio_buffer.clone();
    let app_clone = app.clone();
    let ctx_arc = m.ctx.as_ref().unwrap().clone();

    std::thread::spawn(move || {
        let sample_rate_usize = sample_rate as usize;
        let silence_samples = sample_rate_usize / 2; // 0.5s silence = end of chunk
        let max_chunk_samples = sample_rate_usize * 15; // 15s max chunk
        let min_chunk_samples = sample_rate_usize / 2; // 0.5s min chunk
        let energy_threshold: f32 = 0.0005;

        let mut state = match ctx_arc.lock().map(|ctx| ctx.create_state()) {
            Ok(Ok(s)) => s,
            Ok(Err(e)) => {
                eprintln!("[dictation] create_state error: {}", e);
                return;
            }
            Err(poisoned) => {
                eprintln!("[dictation] WhisperContext mutex poisoned, recovering");
                poisoned
                    .into_inner()
                    .create_state()
                    .expect("Failed to create state after recovery")
            }
        };

        let mut total_processed = 0usize;
        let mut speech_start: Option<usize> = None;

        while running_clone.load(Ordering::Relaxed) {
            std::thread::sleep(std::time::Duration::from_millis(200));

            let (available, has_speech_tail) = {
                let buf_guard = match audio_buf_clone.lock() {
                    Ok(g) => g,
                    Err(poisoned) => {
                        eprintln!("[dictation] audio_buffer mutex poisoned, recovering");
                        poisoned.into_inner()
                    }
                };
                let buf_len = buf_guard.len();
                let avail = buf_len.saturating_sub(total_processed);
                if avail == 0 {
                    continue;
                }

                // Check if the TAIL of unprocessed audio is silent
                let tail_len = avail.min(silence_samples);
                let tail_start = total_processed + avail - tail_len;

                // Bounds check to prevent panic
                if tail_start >= buf_len || total_processed + avail > buf_len {
                    eprintln!(
                        "[dictation] buffer bounds mismatch: tail_start={} buf_len={} end={}",
                        tail_start,
                        buf_len,
                        total_processed + avail
                    );
                    // Reset tracking - buffer state is inconsistent
                    total_processed = buf_len;
                    continue;
                }

                let tail_energy: f32 = buf_guard[tail_start..total_processed + avail]
                    .iter()
                    .map(|s| s * s)
                    .sum::<f32>()
                    / tail_len as f32;
                (avail, tail_energy < energy_threshold)
            };

            if has_speech_tail {
                // Tail is silent — if we were tracking speech, end the chunk
                if let Some(start) = speech_start.take() {
                    let chunk_end = (total_processed + available).saturating_sub(silence_samples);
                    let chunk_len = chunk_end.saturating_sub(start);
                    if chunk_len >= min_chunk_samples {
                        let (chunk, actual_len) = {
                            let buf_guard = match audio_buf_clone.lock() {
                                Ok(g) => g,
                                Err(poisoned) => {
                                    eprintln!("[dictation] audio_buffer mutex poisoned during chunk extraction, recovering");
                                    poisoned.into_inner()
                                }
                            };
                            let safe_end = (start + chunk_len).min(buf_guard.len());
                            let len = safe_end - start;
                            (buf_guard[start..safe_end].to_vec(), len)
                        };
                        total_processed = start + actual_len;
                        process_chunk(&mut state, &chunk, sample_rate, &app_clone);
                    }
                }
            } else {
                // Tail has speech — mark start if not already tracking
                if speech_start.is_none() {
                    speech_start =
                        Some(total_processed + available.saturating_sub(silence_samples / 2));
                }
                // Force process if chunk is too long
                if let Some(start) = speech_start {
                    let chunk_len = total_processed + available - start;
                    if chunk_len >= max_chunk_samples {
                        let (chunk, actual_len) = {
                            let buf_guard = match audio_buf_clone.lock() {
                                Ok(g) => g,
                                Err(poisoned) => {
                                    eprintln!("[dictation] audio_buffer mutex poisoned during chunk extraction, recovering");
                                    poisoned.into_inner()
                                }
                            };
                            let safe_end = (start + max_chunk_samples).min(buf_guard.len());
                            let len = safe_end - start;
                            (buf_guard[start..safe_end].to_vec(), len)
                        };
                        total_processed = start + actual_len;
                        speech_start = None;
                        process_chunk(&mut state, &chunk, sample_rate, &app_clone);
                    }
                }
            }
        }
    });

    Ok(())
}

pub fn stop_dictation(m: &mut DictationManager) {
    m.running.store(false, Ordering::Relaxed);
    if let Some(stream) = m.stream.take() {
        drop(stream);
    }
    if let Ok(mut buf) = m.audio_buffer.lock() {
        buf.clear();
    }
}

fn process_chunk(state: &mut WhisperState, samples: &[f32], sample_rate: u32, app: &AppHandle) {
    let dur = samples.len() as f32 / sample_rate as f32;
    eprintln!("[dictation] chunk {:.1}s", dur);

    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_n_threads(2);
    params.set_language(Some("en"));
    params.set_no_context(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);

    match state.full(params, samples) {
        Ok(_) => {}
        Err(e) => {
            eprintln!("[dictation] error: {}", e);
            return;
        }
    }

    let num_segments = match state.full_n_segments() {
        Ok(n) => n,
        Err(_) => return,
    };
    if num_segments == 0 {
        return;
    }

    let mut full_text = String::new();
    for i in 0..num_segments {
        if let Ok(text) = state.full_get_segment_text(i) {
            let t = text.trim().to_string();
            if !t.is_empty() {
                if !full_text.is_empty() {
                    full_text.push(' ');
                }
                full_text.push_str(&t);
            }
        }
    }

    full_text = clean_whisper_output(&full_text);

    if !full_text.is_empty() {
        eprintln!("[dictation] → \"{}\"", full_text);
        #[derive(serde::Serialize, Clone)]
        struct DR {
            text: String,
            #[serde(rename = "isFinal")]
            is_final: bool,
        }
        let _ = app.emit(
            "dictation-result",
            DR {
                text: full_text,
                is_final: true,
            },
        );
    }
}

fn clean_whisper_output(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '[' => {
                while i < chars.len() && chars[i] != ']' {
                    i += 1;
                }
                i += 1;
            }
            '(' => {
                while i < chars.len() && chars[i] != ')' {
                    i += 1;
                }
                i += 1;
            }
            c => {
                result.push(c);
                i += 1;
            }
        }
    }
    result.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn get_model_path() -> Result<String, String> {
    for name in &["ggml-small.en.bin", "ggml-base.en.bin", "ggml-tiny.en.bin"] {
        if std::path::Path::new(name).exists() {
            return Ok(name.to_string());
        }
        if let Ok(home) = std::env::var("HOME") {
            let path = format!("{}/{}", home, name);
            if std::path::Path::new(&path).exists() {
                return Ok(path);
            }
        }
    }
    Err("Whisper model not found. Download ggml-small.en.bin to ~/".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_removes_bracketed_content() {
        assert_eq!(
            clean_whisper_output("hello [BLANK_AUDIO] world"),
            "hello world"
        );
    }

    #[test]
    fn clean_removes_parenthetical_content() {
        assert_eq!(clean_whisper_output("oh (humming) yeah"), "oh yeah");
    }

    #[test]
    fn clean_removes_nested_markers() {
        assert_eq!(
            clean_whisper_output("[sighs] okay (birds chirping) [BLANK_AUDIO] fine"),
            "okay fine"
        );
    }

    #[test]
    fn clean_collapses_whitespace() {
        assert_eq!(clean_whisper_output("hello   world"), "hello world");
    }

    #[test]
    fn clean_preserves_plain_text() {
        assert_eq!(clean_whisper_output("hello world"), "hello world");
    }

    #[test]
    fn clean_handles_empty() {
        assert_eq!(clean_whisper_output("[BLANK_AUDIO]"), "");
    }

    #[test]
    fn clean_removes_timing_tokens() {
        assert_eq!(clean_whisper_output("ok [_TT_100] now"), "ok now");
    }

    #[test]
    fn clean_removes_multiple_annotations() {
        assert_eq!(
            clean_whisper_output("[Music] hello (laughing) [BLANK_AUDIO] (coughing) world"),
            "hello world"
        );
    }
}
