//! Reading a file at exact times, off the window's thread: the frame at a time, a strip of thumbnails, the peaks of its
//! sound, and what it is. What an editor needs besides a player, which follows a clock and drops late frames.
//!
//! Each request runs on a thread of its own and answers a promise. A reader is kept per file, so frames asked in order
//! (an export walking a clip, a scrub moving forward) decode on from where the last stopped instead of seeking back to
//! a keyframe each time.

use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use alhazen_core::backend::Registry;
use alhazen_core::decode::{DecodedFrame, VideoDecoder};
use alhazen_core::demux::{self, Demuxer, StreamInfo, StreamKind};
use alhazen_core::{OutputPrefs, Source};
use gpui_shell::{HostError, HostModule, HostValue};

/// Decoders and demuxers of every backend compiled in, found once.
static REGISTRY: LazyLock<Arc<Registry>> = LazyLock::new(|| Arc::new(Registry::with_defaults()));
/// The readers kept, by path, the newest last; a few at most.
static READERS: LazyLock<Mutex<Vec<(String, Arc<Mutex<Reader>>)>>> = LazyLock::new(Mutex::default);
const KEPT: usize = 8;
/// Readers of one file at most: one for each place it is read at once.
const PER_FILE: usize = 3;
/// A request further ahead than this seeks instead of decoding through.
const DECODE_THROUGH: Duration = Duration::from_secs(3);

/// A frame as RGBA or BGRA bytes.
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub bytes: Vec<u8>,
    pub time: Duration,
}

struct Reader {
    demuxer: Box<dyn Demuxer>,
    video: Option<Video>,
}

struct Video {
    stream: StreamInfo,
    decoder: Box<dyn VideoDecoder>,
    backend: &'static str,
    /// The last frame decoded at or before the last time asked, and the first after it, held for the next request.
    held: Option<DecodedFrame>,
    ahead: Option<DecodedFrame>,
    /// The time of the last request, so one further on decodes on.
    at: Option<Duration>,
    /// The size frames are wanted at, or none for full size.
    fit: Option<(u32, u32)>,
}

fn open_demuxer(path: &str) -> Result<Box<dyn Demuxer>, String> {
    let source = Source::parse(path).map_err(|error| error.to_string())?;
    let mut src = source.open().map_err(|error| format!("{path} could not be read: {error}"))?;
    let format = demux::probe(src.as_mut())
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("{path} is not a video or sound file this computer reads"))?;
    REGISTRY.open_demuxer(&source, format, src, None).map_err(|error| error.to_string())
}

fn prefs() -> OutputPrefs {
    OutputPrefs { gpu_bgra: true, native: false, ten_bit: false }
}

impl Reader {
    fn open(path: &str) -> Result<Reader, String> {
        let demuxer = open_demuxer(path)?;
        let stream = demuxer.streams().iter().find(|stream| stream.kind == StreamKind::Video && stream.default).or_else(|| demuxer.streams().iter().find(|stream| stream.kind == StreamKind::Video)).cloned();
        let video = match stream {
            None => None,
            Some(stream) => {
                let (backend, decoder) = REGISTRY.open_video_decoder_except(&stream, 0, prefs(), None, None).map_err(|error| error.to_string())?;
                Some(Video { stream, decoder, backend, held: None, ahead: None, at: None, fit: None })
            }
        };
        Ok(Reader { demuxer, video })
    }

    /// The frame shown at `time`: the last whose time is not after it (the first frame for a time before it, the last
    /// for one past the end).
    fn frame_at(&mut self, time: Duration, fit: Option<(u32, u32)>) -> Result<DecodedFrame, String> {
        let video = self.video.as_mut().ok_or("the file has no picture")?;
        if video.fit != fit {
            video.fit = fit;
            video.at = None;
        }
        // Forward and near: decode on. Back, or far ahead: seek to the keyframe before it and decode from there.
        let onward = video.at.is_some_and(|at| time >= at && time - at <= DECODE_THROUGH);
        if !onward {
            self.demuxer.seek(time).map_err(|error| error.to_string())?;
            video.decoder.flush();
            video.held = None;
            video.ahead = None;
        }
        video.at = Some(time);
        // What is held from the last request may already answer this one.
        if let Some(ahead) = video.ahead.take() {
            if ahead.pts() <= time {
                video.held = Some(ahead);
            } else {
                video.ahead = Some(ahead);
                if let Some(held) = &video.held {
                    return Ok(clone_frame(held));
                }
                return Ok(clone_frame(video.ahead.as_ref().expect("just put back")));
            }
        }
        let mut failures = 0;
        let mut ended = false;
        loop {
            // Drain what the decoder has.
            loop {
                match video.decoder.receive_frame() {
                    Ok(Some(frame)) => {
                        if frame.pts() <= time {
                            video.held = Some(frame);
                        } else {
                            let answer = video.held.as_ref().map(clone_frame).unwrap_or_else(|| clone_frame(&frame));
                            video.ahead = Some(frame);
                            return Ok(answer);
                        }
                    }
                    Ok(None) => break,
                    Err(error) => return Err(error.to_string()),
                }
            }
            if ended {
                return video.held.as_ref().map(clone_frame).ok_or_else(|| "the file has no frame there".into());
            }
            match self.demuxer.next_packet().map_err(|error| error.to_string())? {
                None => {
                    video.decoder.send_eof();
                    ended = true;
                }
                Some(packet) if packet.stream == video.stream.id => {
                    video.decoder.set_output_hint(fit);
                    if let Err(error) = video.decoder.send_packet(&packet) {
                        failures += 1;
                        // A decoder that refuses the stream (a codec profile the hardware lacks): the next backend.
                        if failures > 1 || video.held.is_some() {
                            return Err(error.to_string());
                        }
                        let (backend, decoder) = REGISTRY
                            .open_video_decoder_except(&video.stream, 0, prefs(), None, Some(video.backend))
                            .map_err(|_| error.to_string())?;
                        video.backend = backend;
                        video.decoder = decoder;
                        self.demuxer.seek(time).map_err(|error| error.to_string())?;
                    }
                }
                Some(_) => {}
            }
        }
    }
}

/// A frame is an `Arc` inside, or a small copy of planes: cheap enough to hand one out and keep one.
fn clone_frame(frame: &DecodedFrame) -> DecodedFrame {
    match frame {
        DecodedFrame::Yuv(yuv) => DecodedFrame::Yuv(yuv.clone()),
        DecodedFrame::Bgra { width, height, bgra, transfer, pts } => {
            DecodedFrame::Bgra { width: *width, height: *height, bgra: bgra.clone(), transfer: *transfer, pts: *pts }
        }
        #[cfg(target_os = "macos")]
        DecodedFrame::Native(native) => DecodedFrame::Native(native.clone()),
    }
}

/// A decoded frame as packed bytes, scaled down to fit `fit` when it is larger.
fn to_bytes(frame: DecodedFrame, fit: Option<(u32, u32)>, bgra: bool) -> Result<Frame, String> {
    let time = frame.pts();
    let (width, height, mut bytes) = match frame {
        DecodedFrame::Bgra { width, height, bgra, .. } => (width, height, bgra.to_vec()),
        DecodedFrame::Yuv(yuv) => {
            let mut out = Vec::new();
            alhazen_core::convert::frame_to_bgra(&yuv, &mut out).map_err(|error| error.to_string())?;
            (yuv.width, yuv.height, out)
        }
        #[cfg(target_os = "macos")]
        DecodedFrame::Native(native) => {
            let mut out = Vec::new();
            native.to_yuv().and_then(|yuv| alhazen_core::convert::frame_to_bgra(&yuv, &mut out)).map_err(|error| error.to_string())?;
            (native.width, native.height, out)
        }
    };
    let (mut width, mut height) = (width, height);
    if let Some((w, h)) = fit.and_then(|max| alhazen_core::scale::fit_within(width, height, max)) {
        let image = image::RgbaImage::from_raw(width, height, bytes).ok_or("a frame of the wrong size")?;
        bytes = image::imageops::resize(&image, w, h, image::imageops::FilterType::Triangle).into_raw();
        (width, height) = (w, h);
    }
    if !bgra {
        for pixel in bytes.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
    }
    Ok(Frame { width, height, bytes, time })
}

/// A reader of `path` for a request at `time`: the one kept that is just behind it, so it decodes on instead of
/// seeking. A file read at two places at once (a picture-in-picture of the same clip, a crossfade within it) gets a
/// reader for each, up to `PER_FILE`.
fn reader(path: &str, time: Duration) -> Result<Arc<Mutex<Reader>>, String> {
    let mut readers = READERS.lock().map_err(|_| "the readers are broken")?;
    let close = |reader: &Arc<Mutex<Reader>>| {
        reader.try_lock().ok().and_then(|reader| reader.video.as_ref().and_then(|video| video.at)).is_some_and(|at| at <= time && time - at <= DECODE_THROUGH)
    };
    let same: Vec<usize> = readers.iter().enumerate().filter(|(_, (kept, _))| kept == path).map(|(index, _)| index).collect();
    let chosen = same.iter().copied().find(|index| close(&readers[*index].1)).or_else(|| (same.len() >= PER_FILE).then(|| same[0]));
    if let Some(index) = chosen {
        let entry = readers.remove(index);
        let found = entry.1.clone();
        readers.push(entry);
        return Ok(found);
    }
    drop(readers);
    let opened = Arc::new(Mutex::new(Reader::open(path)?));
    let mut readers = READERS.lock().map_err(|_| "the readers are broken")?;
    readers.push((path.to_owned(), opened.clone()));
    if readers.len() > KEPT {
        readers.remove(0);
    }
    Ok(opened)
}

/// The frame of `path` at `time`, as bytes.
pub fn frame(path: &str, time: Duration, fit: Option<(u32, u32)>, bgra: bool) -> Result<Frame, String> {
    let reader = reader(path, time)?;
    let mut reader = reader.lock().map_err(|_| "the reader is broken")?;
    let frame = reader.frame_at(time, fit)?;
    drop(reader);
    to_bytes(frame, fit, bgra)
}

/// What a file is: its length, its picture's size and rate, whether it has sound.
fn probe(path: &str) -> Result<HostValue, String> {
    let demuxer = open_demuxer(path)?;
    let streams = demuxer.streams();
    let video = streams.iter().find(|stream| stream.kind == StreamKind::Video);
    let audio = streams.iter().find(|stream| stream.kind == StreamKind::Audio);
    let duration = streams.iter().filter_map(|stream| stream.duration).max();
    Ok(HostValue::Object(vec![
        ("duration".into(), duration.map(|at| at.as_secs_f64()).into()),
        ("width".into(), video.map_or(0, |video| video.width).into()),
        ("height".into(), video.map_or(0, |video| video.height).into()),
        ("hasVideo".into(), video.is_some().into()),
        ("hasAudio".into(), audio.is_some().into()),
        ("video".into(), video.map(|video| video.codec.to_string()).into()),
        ("audio".into(), audio.map(|audio| audio.codec.to_string()).into()),
        ("sampleRate".into(), audio.map_or(0, |audio| audio.sample_rate).into()),
        ("channels".into(), audio.map_or(0, |audio| audio.channels as u32).into()),
    ]))
}

/// The file's sound from `from` for `length`, decoded, resampled to `rate` and mixed to `channels` (1 or 2), as
/// interleaved f32. Silence where the file has none (before its sound starts, after it ends, or no sound at all), so
/// the answer is always `length × rate` frames: what an export lays under a clip.
pub fn samples(path: &str, from: Duration, length: Duration, rate: u32, channels: u16) -> Result<Vec<f32>, String> {
    let frames = (length.as_secs_f64() * rate as f64).round() as usize;
    let channels = channels.clamp(1, 2) as usize;
    let mut out = vec![0f32; frames * channels];
    let mut demuxer = open_demuxer(path)?;
    let Some(stream) = demuxer.streams().iter().find(|stream| stream.kind == StreamKind::Audio).cloned() else {
        return Ok(out);
    };
    let mut decoder = REGISTRY.open_audio_decoder(&stream, None).map_err(|error| error.to_string())?;
    demuxer.seek(from.saturating_sub(stream.seek_preroll + Duration::from_millis(200))).map_err(|error| error.to_string())?;
    let end = from + length;
    let start = from.as_secs_f64();
    let mut ended = false;
    let mut place = |buffer: alhazen_core::decode::AudioBuffer| -> bool {
        let source_channels = buffer.channels.max(1) as usize;
        let source_rate = buffer.rate.max(1) as f64;
        let first = buffer.pts.as_secs_f64();
        let count = buffer.frames();
        // Nearest-sample resampling with linear interpolation: enough for an export's mix.
        let at_out = |index: usize| first + index as f64 / source_rate;
        if at_out(count) < start {
            return true;
        }
        let begin = (((first - start) * rate as f64).floor().max(0.)) as usize;
        let finish = (((at_out(count) - start) * rate as f64).ceil().max(0.) as usize).min(frames);
        for frame in begin..finish {
            let t = start + frame as f64 / rate as f64;
            let position = (t - first) * source_rate;
            if position < 0. || position > (count - 1) as f64 {
                continue;
            }
            let low = position.floor() as usize;
            let high = (low + 1).min(count - 1);
            let fraction = (position - low as f64) as f32;
            let sample = |index: usize, channel: usize| buffer.samples[index * source_channels + channel.min(source_channels - 1)];
            for channel in 0..channels {
                let value = if channels == 1 && source_channels > 1 {
                    (0..source_channels).map(|c| sample(low, c) * (1. - fraction) + sample(high, c) * fraction).sum::<f32>() / source_channels as f32
                } else {
                    sample(low, channel) * (1. - fraction) + sample(high, channel) * fraction
                };
                out[frame * channels + channel] = value;
            }
        }
        buffer.pts < end
    };
    loop {
        while let Some(buffer) = decoder.receive_samples().map_err(|error| error.to_string())? {
            if !place(buffer) {
                return Ok(out);
            }
        }
        if ended {
            return Ok(out);
        }
        match demuxer.next_packet().map_err(|error| error.to_string())? {
            None => {
                decoder.send_eof();
                ended = true;
            }
            Some(packet) if packet.stream == stream.id => decoder.send_packet(&packet).map_err(|error| error.to_string())?,
            Some(_) => {}
        }
    }
}

/// The loudest sample of each of `buckets` equal parts of the file's sound, 0 to 1, as numbers.
#[cfg(test)]
pub fn peaks_of(path: &str, buckets: usize) -> Result<Vec<f64>, String> {
    let read = peaks(path, buckets)?;
    Ok(read.get("peaks").and_then(HostValue::as_array).unwrap_or_default().iter().filter_map(HostValue::as_number).collect())
}

/// The loudest sample of each of `buckets` equal parts of the file's sound, 0 to 1: a waveform to draw.
fn peaks(path: &str, buckets: usize) -> Result<HostValue, String> {
    let mut demuxer = open_demuxer(path)?;
    let Some(stream) = demuxer.streams().iter().find(|stream| stream.kind == StreamKind::Audio).cloned() else {
        return Ok(HostValue::Object(vec![("peaks".into(), HostValue::Array(Vec::new())), ("duration".into(), HostValue::Null)]));
    };
    let duration = demuxer.streams().iter().filter_map(|stream| stream.duration).max();
    let mut decoder = REGISTRY.open_audio_decoder(&stream, None).map_err(|error| error.to_string())?;
    // Peaks by time, in hundredths of a second, then gathered into the buckets once the length is known.
    let mut fine: Vec<f32> = Vec::new();
    let mut take = |buffer: alhazen_core::decode::AudioBuffer| {
        let channels = buffer.channels.max(1) as usize;
        let rate = buffer.rate.max(1) as f64;
        let start = buffer.pts.as_secs_f64();
        for (index, frame) in buffer.samples.chunks(channels).enumerate() {
            let slot = ((start + index as f64 / rate) * 100.) as usize;
            if slot >= fine.len() {
                fine.resize(slot + 1, 0.);
            }
            let loudest = frame.iter().fold(0f32, |most, sample| most.max(sample.abs()));
            fine[slot] = fine[slot].max(loudest);
        }
    };
    let mut ended = false;
    loop {
        while let Some(buffer) = decoder.receive_samples().map_err(|error| error.to_string())? {
            take(buffer);
        }
        if ended {
            break;
        }
        match demuxer.next_packet().map_err(|error| error.to_string())? {
            None => {
                decoder.send_eof();
                ended = true;
            }
            Some(packet) if packet.stream == stream.id => decoder.send_packet(&packet).map_err(|error| error.to_string())?,
            Some(_) => {}
        }
    }
    let buckets = buckets.clamp(1, 20_000);
    let length = duration.map_or(fine.len() as f64 / 100., |at| at.as_secs_f64()).max(0.01);
    let mut out = vec![0f32; buckets];
    for (slot, peak) in fine.iter().enumerate() {
        let bucket = ((slot as f64 / 100. / length) * buckets as f64) as usize;
        if let Some(cell) = out.get_mut(bucket.min(buckets - 1)) {
            *cell = cell.max(peak.min(1.));
        }
    }
    Ok(HostValue::Object(vec![
        ("peaks".into(), HostValue::Array(out.into_iter().map(|peak| HostValue::from((peak * 1000.).round() / 1000.)).collect())),
        ("duration".into(), length.into()),
    ]))
}

/// Runs `work` on a thread of its own and answers the script's promise with what it gives.
fn background(work: impl FnOnce() -> Result<HostValue, String> + Send + 'static) -> impl std::future::Future<Output = Result<HostValue, HostError>> + Send {
    let (send, receive) = async_channel::bounded(1);
    let started = std::thread::Builder::new().name("media-read".into()).spawn(move || {
        let _ = send.send_blocking(work());
    });
    async move {
        started.map_err(|error| HostError::new(format!("the file could not be read: {error}")))?;
        receive.recv().await.map_err(|_| HostError::new("reading the file stopped"))?.map_err(HostError::new)
    }
}

fn frame_value(frame: Frame) -> HostValue {
    HostValue::Object(vec![
        ("bytes".into(), HostValue::Bytes(frame.bytes)),
        ("width".into(), frame.width.into()),
        ("height".into(), frame.height.into()),
        ("time".into(), frame.time.as_secs_f64().into()),
    ])
}

/// A full path that is a file, or the error a script reads.
pub fn file(path: &str) -> Result<String, HostError> {
    let at = std::path::Path::new(path);
    if !at.is_absolute() {
        return Err(HostError::new("media reads a file by its full path, such as an upload's `path`"));
    }
    if !at.is_file() {
        return Err(HostError::new(format!("there is no file at {path}")));
    }
    Ok(path.to_owned())
}

pub fn fit_of(options: Option<&HostValue>) -> Option<(u32, u32)> {
    let side = |name: &str| options.and_then(|options| options.get(name)).and_then(HostValue::as_number).filter(|value| value.is_finite() && *value >= 1.);
    match (side("maxWidth"), side("maxHeight")) {
        (None, None) => None,
        (width, height) => Some((width.map_or(u32::MAX, |w| w as u32), height.map_or(u32::MAX, |h| h as u32))),
    }
}

pub(super) fn functions(module: HostModule) -> HostModule {
    module
        .async_function("probe", |arguments| {
            let path = file(arguments.string(0)?)?;
            Ok(background(move || probe(&path)))
        })
        .async_function("frameAt", |arguments| {
            let path = file(arguments.string(0)?)?;
            let seconds = arguments.number(1)?;
            if !seconds.is_finite() {
                return Err(HostError::new("media.frameAt takes a number of seconds"));
            }
            let options = arguments.get(2);
            let fit = fit_of(options);
            let bgra = super::is_bgra(options)?;
            Ok(background(move || frame(&path, Duration::from_secs_f64(seconds.max(0.)), fit, bgra).map(frame_value)))
        })
        .async_function("thumbnails", |arguments| {
            let path = file(arguments.string(0)?)?;
            let count = arguments.number(1)?.clamp(1., 200.) as usize;
            let options = arguments.get(2);
            let fit = fit_of(options).or(Some((160, 90)));
            let bgra = super::is_bgra(options)?;
            Ok(background(move || {
                let duration = demux_duration(&path)?;
                let mut out = Vec::with_capacity(count);
                for index in 0..count {
                    // The middle of each equal part, so the first is not a black first frame.
                    let at = duration.mul_f64((index as f64 + 0.5) / count as f64);
                    out.push(frame_value(frame(&path, at, fit, bgra)?));
                }
                Ok(HostValue::Array(out))
            }))
        })
        .async_function("samples", |arguments| {
            let path = file(arguments.string(0)?)?;
            let from = arguments.number(1)?;
            let length = arguments.number(2)?;
            if !from.is_finite() || !length.is_finite() || from < 0. || length <= 0. || length > 600. {
                return Err(HostError::new("media.samples takes a start and a length in seconds (up to 600)"));
            }
            let options = arguments.get(3);
            let number = |name: &str| options.and_then(|options| options.get(name)).and_then(HostValue::as_number);
            let rate = number("sampleRate").unwrap_or(48_000.).clamp(8_000., 96_000.) as u32;
            let channels = number("channels").unwrap_or(2.).clamp(1., 2.) as u16;
            Ok(background(move || {
                let samples = samples(&path, Duration::from_secs_f64(from), Duration::from_secs_f64(length), rate, channels)?;
                let bytes: Vec<u8> = samples.iter().flat_map(|sample| sample.to_le_bytes()).collect();
                Ok(HostValue::Object(vec![
                    ("bytes".into(), HostValue::Bytes(bytes)),
                    ("sampleRate".into(), rate.into()),
                    ("channels".into(), (channels as u32).into()),
                ]))
            }))
        })
        .async_function("peaks", |arguments| {
            let path = file(arguments.string(0)?)?;
            let buckets = arguments.get(1).and_then(HostValue::as_number).unwrap_or(400.) as usize;
            Ok(background(move || peaks(&path, buckets)))
        })
}

pub(super) fn demux_duration(path: &str) -> Result<Duration, String> {
    let demuxer = open_demuxer(path)?;
    demuxer.streams().iter().filter_map(|stream| stream.duration).max().ok_or_else(|| "the file does not say how long it is".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A clip made by ffmpeg when it is installed: `testsrc` shows the frame number, so an exact frame can be checked
    /// by time. Skipped without ffmpeg.
    fn clip(name: &str, args: &[&str]) -> Option<String> {
        let dir = std::env::temp_dir().join("spaces-media-test");
        std::fs::create_dir_all(&dir).ok()?;
        let path = dir.join(name);
        if !path.exists() {
            let made = std::process::Command::new("ffmpeg").args(["-loglevel", "error", "-y"]).args(args).arg(&path).status().ok()?;
            if !made.success() {
                return None;
            }
        }
        Some(path.to_string_lossy().into_owned())
    }

    #[test]
    fn frames_at_exact_times_forward_and_back() {
        let Some(path) = clip("count.mp4", &["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=6", "-g", "50", "-pix_fmt", "yuv420p", "-c:v", "libx264"]) else {
            eprintln!("no ffmpeg: skipped");
            return;
        };
        let started = std::time::Instant::now();
        for (asked, expect) in [(0.0, 0.0), (1.0, 1.0), (1.03, 1.0), (1.04, 1.04), (5.99, 5.96), (2.5, 2.48), (2.52, 2.52)] {
            let got = frame(&path, Duration::from_secs_f64(asked), None, false).expect("a frame");
            assert!((got.time.as_secs_f64() - expect).abs() < 0.005, "asked {asked}, got the frame at {:?}, wanted {expect}", got.time);
            assert_eq!((got.width, got.height), (320, 180));
            assert_eq!(got.bytes.len(), 320 * 180 * 4);
        }
        // A whole second read frame by frame, as an export does: decoded on, not sought each time.
        let walked = std::time::Instant::now();
        for index in 0..25 {
            let got = frame(&path, Duration::from_secs_f64(3. + index as f64 / 25.), Some((160, 90)), false).expect("a frame");
            assert_eq!((got.width, got.height), (160, 90));
        }
        eprintln!("7 frames sought in {:?}, 25 in order in {:?}", walked - started, walked.elapsed());
    }

    #[test]
    fn peaks_follow_the_sound() {
        // One second of silence, then a second of a loud tone.
        let Some(path) = clip("tone.m4a", &["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=1", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1", "-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-c:a", "aac"]) else {
            eprintln!("no ffmpeg: skipped");
            return;
        };
        let read = peaks(&path, 20).expect("peaks");
        let peaks: Vec<f64> = read.get("peaks").and_then(HostValue::as_array).expect("a list").iter().filter_map(HostValue::as_number).collect();
        assert_eq!(peaks.len(), 20);
        assert!(peaks[2..8].iter().all(|peak| *peak < 0.01), "the first second is silent: {peaks:?}");
        // ffmpeg's sine is at 1/8 of full scale.
        assert!(peaks[12..18].iter().all(|peak| (0.1..0.15).contains(peak)), "the second is the tone: {peaks:?}");
    }
}

#[cfg(test)]
mod sample_tests {
    use super::*;

    #[test]
    fn samples_come_at_their_time_and_rate() {
        let dir = std::env::temp_dir().join("spaces-media-test");
        let path = dir.join("tone.m4a");
        if !path.exists() {
            eprintln!("run peaks_follow_the_sound first (needs ffmpeg): skipped");
            return;
        }
        let path = path.to_string_lossy().into_owned();
        // The tone starts at 1 s: half a second from 0.75 has a quarter of silence, then the tone.
        let read = samples(&path, Duration::from_secs_f64(0.75), Duration::from_secs_f64(0.5), 24_000, 2).expect("samples");
        assert_eq!(read.len(), 12_000 * 2, "length × rate frames, two channels");
        let loud = |range: std::ops::Range<usize>| read[range.start * 2..range.end * 2].iter().fold(0f32, |most, s| most.max(s.abs()));
        assert!(loud(0..5_500) < 0.01, "silent before the tone");
        assert!(loud(6_500..12_000) > 0.1, "the tone after 1 s");
        // Past the end: silence, still the length asked.
        let after = samples(&path, Duration::from_secs(5), Duration::from_secs(1), 48_000, 1).expect("samples");
        assert_eq!(after.len(), 48_000);
        assert!(after.iter().all(|s| *s == 0.));
    }
}
