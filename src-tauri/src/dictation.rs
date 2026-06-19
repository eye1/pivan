// Cross-platform dictation using cpal (mic capture) + whisper-rs (local STT).
// No browser APIs, no Apple Speech framework, no entitlements.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

pub(crate) struct DictationManager {
    running: Arc<AtomicBool>,
    stream: Option<cpal::Stream>,
    audio_buffer: Arc<Mutex<Vec<f32>>>,
    ctx: Option<Arc<Mutex<WhisperContext>>>,
}

impl DictationManager {
    /// Check if model is loaded.
    #[cfg(test)]
    pub(crate) fn is_loaded(&self) -> bool {
        self.ctx.is_some()
    }

    /// Load Whisper only when dictation is actually requested. Keeping this
    /// lazy avoids a ~500 MB backend baseline for sessions that never use mic.
    pub(crate) fn ensure_loaded(&mut self) -> Result<(), String> {
        if self.ctx.is_none() {
            self.ctx = Some(load_model()?);
        }
        Ok(())
    }

    /// Drop the Whisper context after dictation stops so the backend can return
    /// to a low-memory baseline. Any in-flight transcription thread holds its
    /// own Arc clone until it exits.
    pub(crate) fn unload(&mut self) {
        self.ctx = None;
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

fn load_model() -> Result<Arc<Mutex<WhisperContext>>, String> {
    let path = get_model_path()?;
    WhisperContext::new_with_params(&path, WhisperContextParameters::default())
        .map(|ctx| Arc::new(Mutex::new(ctx)))
        .map_err(|err| format!("Failed to load Whisper model: {err}"))
}

pub(crate) fn start_dictation(m: &mut DictationManager, app: AppHandle) -> Result<(), String> {
    if m.running.load(Ordering::Relaxed) {
        return Ok(()); // silently ignore duplicate start
    }

    m.ensure_loaded()?;

    // Set up cpal audio capture.
    let host = cpal::default_host();
    let device = host.default_input_device().ok_or("No microphone found")?;
    let config = device
        .default_input_config()
        .map_err(|e| format!("Failed to get mic config: {}", e))?;
    let sample_rate = config.sample_rate().0;

    let stream =
        build_dictation_audio_stream(&device, config, m.running.clone(), m.audio_buffer.clone())?;
    stream
        .play()
        .map_err(|e| format!("Failed to start audio: {}", e))?;

    m.stream = Some(stream);
    m.running.store(true, Ordering::Relaxed);

    // Spawn the transcription thread. The thread owns its own clones and exits
    // when `running` is cleared by `stop_dictation`.
    let running_clone = m.running.clone();
    let audio_buf_clone = m.audio_buffer.clone();
    let ctx_arc = m
        .ctx
        .as_ref()
        .ok_or("Dictation model not loaded after initialization")?
        .clone();

    std::thread::spawn(move || {
        run_dictation_transcription_loop(ctx_arc, audio_buf_clone, running_clone, sample_rate, app);
    });

    Ok(())
}

/// Build the cpal input stream that pushes mono F32 samples into the shared
/// audio buffer while dictation is running. Only F32 input is supported.
fn build_dictation_audio_stream(
    device: &cpal::Device,
    config: cpal::SupportedStreamConfig,
    running: Arc<AtomicBool>,
    audio_buffer: Arc<Mutex<Vec<f32>>>,
) -> Result<cpal::Stream, String> {
    let channels = config.channels() as usize;
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => device
            .build_input_stream(
                &config.into(),
                move |data: &[f32], _: &cpal::InputCallbackInfo| {
                    if !running.load(Ordering::Relaxed) {
                        return;
                    }
                    let mut buf = match audio_buffer.lock() {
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
            .map_err(|e| format!("Failed to open microphone: {}", e))?,
        _ => return Err("Unsupported sample format — expected F32".into()),
    };
    Ok(stream)
}

/// Transcription thread body: drains the shared audio buffer, detects speech
/// chunk boundaries by tail-energy/silence and max-chunk-length, and transcribes
/// each chunk through the Whisper state. Exits when `running_clone` is cleared.
fn run_dictation_transcription_loop(
    ctx_arc: Arc<Mutex<WhisperContext>>,
    audio_buf_clone: Arc<Mutex<Vec<f32>>>,
    running_clone: Arc<AtomicBool>,
    sample_rate: u32,
    app_clone: AppHandle,
) {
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
            match poisoned.into_inner().create_state() {
                Ok(state) => state,
                Err(err) => {
                    eprintln!("[dictation] create_state after recovery error: {}", err);
                    return;
                }
            }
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
}

pub(crate) fn stop_dictation(m: &mut DictationManager) {
    m.running.store(false, Ordering::Relaxed);
    if let Some(stream) = m.stream.take() {
        drop(stream);
    }
    if let Ok(mut buf) = m.audio_buffer.lock() {
        buf.clear();
    }
    m.unload();
}

fn process_chunk(state: &mut WhisperState, samples: &[f32], _sample_rate: u32, app: &AppHandle) {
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
    use crate::test_support::{env_guard, HomeGuard};
    use std::path::PathBuf;

    struct CwdGuard(PathBuf);

    impl CwdGuard {
        fn set(path: &std::path::Path) -> Self {
            let previous = std::env::current_dir().unwrap();
            std::env::set_current_dir(path).unwrap();
            Self(previous)
        }
    }

    impl Drop for CwdGuard {
        fn drop(&mut self) {
            std::env::set_current_dir(&self.0).unwrap();
        }
    }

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

    #[test]
    fn default_manager_is_not_loaded() {
        let manager = DictationManager::default();
        assert!(!manager.is_loaded());
    }

    #[test]
    fn stop_dictation_clears_running_flag_and_buffer() {
        let mut manager = DictationManager::default();
        manager.running.store(true, Ordering::Relaxed);
        manager.audio_buffer.lock().unwrap().extend([0.1, 0.2, 0.3]);

        stop_dictation(&mut manager);

        assert!(!manager.running.load(Ordering::Relaxed));
        assert!(manager.audio_buffer.lock().unwrap().is_empty());
    }

    #[test]
    fn get_model_path_finds_model_in_home_directory() {
        let _env_guard = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let model_path = dir.path().join("ggml-base.en.bin");
        std::fs::write(&model_path, b"model").unwrap();

        let resolved = get_model_path().unwrap();

        assert_eq!(resolved, model_path.to_string_lossy());
    }

    #[test]
    fn get_model_path_returns_error_when_no_model_exists() {
        let _env_guard = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());

        let err = get_model_path().unwrap_err();

        assert!(err.contains("Whisper model not found"));
    }

    #[test]
    fn get_model_path_prefers_current_directory_before_home() {
        let _env_guard = env_guard();
        let cwd = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let _cwd = CwdGuard::set(cwd.path());
        let _home = HomeGuard::set(home.path());
        std::fs::write(cwd.path().join("ggml-small.en.bin"), b"cwd-model").unwrap();
        std::fs::write(home.path().join("ggml-base.en.bin"), b"home-model").unwrap();

        let resolved = get_model_path().unwrap();

        assert_eq!(resolved, "ggml-small.en.bin");
    }

    #[test]
    fn load_model_returns_error_when_model_is_missing() {
        let _env_guard = env_guard();
        let cwd = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let _cwd = CwdGuard::set(cwd.path());
        let _home = HomeGuard::set(home.path());

        assert!(load_model().is_err());
    }
}
