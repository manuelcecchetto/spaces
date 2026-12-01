//! Writing a video file: frames and sound in, an MP4 out. What an editor exports with.
//!
//! A script opens an encoder (`media.encode`), hands it frames as bytes with their times and sound as samples, and
//! finishes it; the file is written as they come, so memory holds a few frames, not the film. Each encoder runs on a
//! thread of its own that owns the system's writer; the script's calls only queue work for it.
//!
//! The Mac encodes with AVFoundation (H.264 or HEVC, AAC), on its media engine. Elsewhere the person's ffmpeg is run
//! as a program when it is installed (`ffmpeg.rs` beside this). No encoder is shipped or linked.

use std::sync::mpsc;
use std::time::Duration;

use gpui_shell::{HostError, HostModule, HostValue};

/// What the file will be.
#[derive(Clone, Debug)]
pub struct Settings {
    pub path: std::path::PathBuf,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub codec: Codec,
    /// Bits a second of picture; chosen from the size when not said.
    pub bitrate: Option<u32>,
    /// Sound, when there is any: samples a second and channels (1 or 2).
    pub audio: Option<(u32, u16)>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Codec {
    H264,
    Hevc,
}

/// One piece of work for an encoder's thread.
pub enum Work {
    /// BGRA bytes, tightly packed, at a time from the start.
    Frame { bgra: Vec<u8>, at: Duration },
    /// Interleaved f32 samples starting at a time.
    Sound { samples: Vec<f32>, at: Duration },
    Finish(mpsc::Sender<Result<(), String>>),
    Cancel,
}

/// The system's writer, on the thread that owns it.
pub trait Writer {
    fn frame(&mut self, bgra: &[u8], at: Duration) -> Result<(), String>;
    fn sound(&mut self, samples: &[f32], at: Duration) -> Result<(), String>;
    fn finish(self: Box<Self>) -> Result<(), String>;
    fn cancel(self: Box<Self>);
    /// Whether the picture's input takes a frame now; the sound's is asked of `sound_ready`.
    fn frame_ready(&self) -> bool {
        true
    }
    fn sound_ready(&self) -> bool {
        true
    }
    /// No more sound will come: the picture may run on alone.
    fn end_sound(&mut self) {}
}

fn writer(settings: &Settings) -> Result<Box<dyn Writer>, String> {
    #[cfg(target_os = "macos")]
    {
        mac::MacWriter::open(settings).map(|writer| Box::new(writer) as Box<dyn Writer>)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = settings;
        Err("exporting video needs a Mac for now".into())
    }
}

/// An encoder a script holds: its queue and how far it got.
pub struct Encoder {
    queue: mpsc::SyncSender<Work>,
    pub settings: Settings,
    /// Set by the thread: the first error, after which nothing more is written.
    failed: std::sync::Arc<std::sync::Mutex<Option<String>>>,
    pub frames: u64,
}

impl Encoder {
    pub fn open(settings: Settings) -> Result<Encoder, String> {
        if settings.path.exists() {
            return Err(format!("{} is already there; export to a new name", settings.path.display()));
        }
        if settings.width == 0 || settings.height == 0 || settings.width > 8192 || settings.height > 8192 {
            return Err(format!("a video is 2 to 8192 pixels a side, not {}×{}", settings.width, settings.height));
        }
        // Encoders want even sides.
        if settings.width % 2 == 1 || settings.height % 2 == 1 {
            return Err(format!("a video's width and height must be even, not {}×{}", settings.width, settings.height));
        }
        let (queue, work) = mpsc::sync_channel::<Work>(16);
        let (opened, opening) = mpsc::channel::<Result<(), String>>();
        let failed = std::sync::Arc::new(std::sync::Mutex::new(None));
        let failing = failed.clone();
        let made = settings.clone();
        std::thread::Builder::new()
            .name("media-encode".into())
            .spawn(move || {
                let mut writer = match writer(&made) {
                    Ok(writer) => {
                        let _ = opened.send(Ok(()));
                        writer
                    }
                    Err(error) => {
                        let _ = opened.send(Err(error));
                        return;
                    }
                };
                let fail = |error: String| {
                    if let Ok(mut slot) = failing.lock() {
                        slot.get_or_insert(error);
                    }
                };
                // Frames and sound wait here and are written in time order, the one behind first: the system's
                // writer interleaves its inputs and stops taking one that runs far ahead of the other, so a script
                // that hands all the frames and then all the sound would otherwise stall it.
                let mut frames: std::collections::VecDeque<(Vec<u8>, Duration)> = Default::default();
                let mut sounds: std::collections::VecDeque<(Vec<f32>, Duration)> = Default::default();
                let has_sound = made.audio.is_some();
                let mut finishing: Option<mpsc::Sender<Result<(), String>>> = None;
                let broken = || failing.lock().map(|slot| slot.is_some()).unwrap_or(true);
                // The writer wants more of the other input before it takes the next of this one, and none of it is
                // here yet: wait for work instead of trying again at once.
                let mut want_sound = false;
                let mut sound_ended = false;
                let mut idle = false;
                let mut idle_for = 0u32;
                loop {
                    // Take what has come; wait for more only when there is nothing that may be written yet.
                    let ready = |frames: &std::collections::VecDeque<(Vec<u8>, Duration)>, sounds: &std::collections::VecDeque<(Vec<f32>, Duration)>, finishing: bool| {
                        finishing || !has_sound || (!frames.is_empty() && !sounds.is_empty()) || frames.len() > 240 || sounds.len() > 2_000
                    };
                    let wait = (want_sound && finishing.is_none()) || !ready(&frames, &sounds, finishing.is_some());
                    want_sound = false;
                    let next = if wait {
                        work.recv().ok()
                    } else if idle {
                        // The writer is busy with what it has: give it a moment, taking new work as it comes.
                        idle_for += 1;
                        if idle_for > 15_000 {
                            fail("the encoder stopped taking frames and sound".into());
                            idle_for = 0;
                        }
                        match work.recv_timeout(Duration::from_millis(2)) {
                            Ok(work) => Some(work),
                            Err(mpsc::RecvTimeoutError::Timeout) => None,
                            // All was sent: the moment is still the writer's.
                            Err(mpsc::RecvTimeoutError::Disconnected) => {
                                std::thread::sleep(Duration::from_millis(2));
                                None
                            }
                        }
                    } else {
                        idle_for = 0;
                        work.try_recv().ok()
                    };
                    match next {
                        Some(Work::Frame { bgra, at }) => {
                            frames.push_back((bgra, at));
                            continue;
                        }
                        Some(Work::Sound { samples, at }) => {
                            // In pieces of a tenth of a second, so they interleave with the frames by time: a piece
                            // seconds long would put the writer's sound that far ahead of its picture, and it then
                            // takes no more sound until the picture catches up, which never comes.
                            let (rate, channels) = made.audio.map(|(rate, channels)| (rate as usize, channels as usize)).unwrap_or((48_000, 2));
                            let piece = (rate / 10).max(1) * channels;
                            for (index, part) in samples.chunks(piece).enumerate() {
                                let offset = Duration::from_secs_f64((index * piece / channels) as f64 / rate as f64);
                                sounds.push_back((part.to_vec(), at + offset));
                            }
                            continue;
                        }
                        Some(Work::Finish(answer)) => {
                            finishing = Some(answer);
                            continue;
                        }
                        Some(Work::Cancel) => {
                            writer.cancel();
                            return;
                        }
                        None if finishing.is_none() && frames.is_empty() && sounds.is_empty() => break,
                        None => {}
                    }
                    // Write the earliest of the two heads (all of one when the other is done or absent).
                    let frame_at = frames.front().map(|(_, at)| *at);
                    let sound_at = sounds.front().map(|(_, at)| *at);
                    let take_frame = match (frame_at, sound_at) {
                        (Some(frame), Some(sound)) => frame <= sound,
                        (Some(_), None) if finishing.is_some() || !has_sound || frames.len() > 240 => true,
                        (Some(_), None) => continue,
                        // Sound alone is written once nothing more can come before it; never a frame here.
                        (None, Some(_)) if finishing.is_some() || sounds.len() > 2_000 => false,
                        (None, Some(_)) => continue,
                        (None, None) => {
                            if let Some(answer) = finishing.take() {
                                let result = match failing.lock().ok().and_then(|slot| slot.clone()) {
                                    Some(error) => {
                                        writer.cancel();
                                        Err(error)
                                    }
                                    None => writer.finish(),
                                };
                                let _ = answer.send(result);
                                return;
                            }
                            continue;
                        }
                    };
                    // The writer interleaves by its own measure and says so input by input, moment by moment: write
                    // only to an input that takes it now, the other when the chosen one is full, and otherwise wait
                    // a moment for the writer (or for the work it wants). Never block inside the writer.
                    let frame_ok = !frames.is_empty() && writer.frame_ready();
                    let sound_ok = !sounds.is_empty() && writer.sound_ready();
                    let take_frame = if take_frame && !frame_ok {
                        if sound_ok {
                            false
                        } else if sounds.is_empty() && has_sound && !sound_ended && finishing.is_some() {
                            // Nothing more of sound will come: let the picture run on alone.
                            writer.end_sound();
                            sound_ended = true;
                            continue;
                        } else {
                            want_sound = sounds.is_empty() && has_sound && !sound_ended;
                            idle = true;
                            continue;
                        }
                    } else if !take_frame && !sound_ok {
                        if frame_ok {
                            true
                        } else {
                            idle = true;
                            continue;
                        }
                    } else {
                        take_frame
                    };
                    idle = false;
                    if take_frame {
                        let (bgra, at) = frames.pop_front().expect("a frame");
                        if !broken() {
                            if let Err(error) = writer.frame(&bgra, at) {
                                fail(error);
                            }
                        }
                    } else {
                        let Some((samples, at)) = sounds.pop_front() else { continue };
                        if !broken() {
                            if let Err(error) = writer.sound(&samples, at) {
                                fail(error);
                            }
                        }
                    }
                }
                // The script went away without finishing: the half-written file is removed.
                writer.cancel();
            })
            .map_err(|error| format!("the export could not start: {error}"))?;
        opening.recv().map_err(|_| "the export stopped as it started".to_string())??;
        Ok(Encoder { queue, settings, failed, frames: 0 })
    }

    pub fn failure(&self) -> Option<String> {
        self.failed.lock().ok().and_then(|slot| slot.clone())
    }

    /// Queues a frame; waits while the encoder is eight frames behind, which is what keeps memory small.
    pub fn frame(&mut self, bgra: Vec<u8>, at: Duration) -> Result<(), String> {
        if let Some(error) = self.failure() {
            return Err(error);
        }
        let wanted = self.settings.width as usize * self.settings.height as usize * 4;
        if bgra.len() != wanted {
            return Err(format!("a frame of this export is {wanted} bytes ({}×{}, 4 a pixel), not {}", self.settings.width, self.settings.height, bgra.len()));
        }
        self.queue.send(Work::Frame { bgra, at }).map_err(|_| "the export has stopped".to_string())?;
        self.frames += 1;
        Ok(())
    }

    pub fn sound(&mut self, samples: Vec<f32>, at: Duration) -> Result<(), String> {
        if let Some(error) = self.failure() {
            return Err(error);
        }
        let (_, channels) = self.settings.audio.ok_or("this export was opened without sound")?;
        if samples.len() % channels as usize != 0 {
            return Err(format!("sound for {channels} channels comes in groups of {channels} samples"));
        }
        self.queue.send(Work::Sound { samples, at }).map_err(|_| "the export has stopped".to_string())
    }

    /// Ends the file; answers once it is written.
    pub fn finish(self) -> mpsc::Receiver<Result<(), String>> {
        let (answer, answered) = mpsc::channel();
        if self.queue.send(Work::Finish(answer.clone())).is_err() {
            let _ = answer.send(Err("the export had already stopped".into()));
        }
        answered
    }

    pub fn cancel(self) {
        let _ = self.queue.send(Work::Cancel);
    }
}

#[cfg(target_os = "macos")]
mod mac {
    //! AVAssetWriter with a pixel buffer adaptor for the picture and an input for AAC sound.

    use std::ffi::c_void;
    use std::ptr::NonNull;
    use std::time::Duration;

    use objc2::Message;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_av_foundation::{
        AVAssetWriter, AVAssetWriterInput, AVAssetWriterInputPixelBufferAdaptor, AVAssetWriterStatus, AVFileTypeMPEG4, AVMediaTypeAudio,
        AVMediaTypeVideo, AVVideoAverageBitRateKey, AVVideoCodecKey, AVVideoCodecTypeH264, AVVideoCodecTypeHEVC, AVVideoCompressionPropertiesKey,
        AVVideoHeightKey, AVVideoWidthKey,
    };
    use objc2_avf_audio::{AVEncoderBitRateKey, AVFormatIDKey, AVNumberOfChannelsKey, AVSampleRateKey};
    use objc2_core_audio_types::{AudioStreamBasicDescription, kAudioFormatFlagIsFloat, kAudioFormatFlagIsPacked, kAudioFormatLinearPCM, kAudioFormatMPEG4AAC};
    use objc2_core_media::{CMBlockBuffer, CMFormatDescription, CMSampleBuffer, CMTime};
    use objc2_core_video::{CVPixelBuffer, CVPixelBufferPool, kCVPixelFormatType_32BGRA};
    use objc2_foundation::{NSDictionary, NSNumber, NSString, NSURL};

    use super::{Codec, Settings};

    unsafe extern "C-unwind" {
        fn CVPixelBufferPoolCreatePixelBuffer(allocator: *const c_void, pool: &CVPixelBufferPool, out: NonNull<*mut CVPixelBuffer>) -> i32;
        fn CVPixelBufferLockBaseAddress(buffer: &CVPixelBuffer, flags: u64) -> i32;
        fn CVPixelBufferUnlockBaseAddress(buffer: &CVPixelBuffer, flags: u64) -> i32;
        fn CVPixelBufferGetBaseAddress(buffer: &CVPixelBuffer) -> *mut c_void;
        fn CVPixelBufferGetBytesPerRow(buffer: &CVPixelBuffer) -> usize;
        fn CFRelease(object: *const c_void);
        fn CMAudioFormatDescriptionCreate(
            allocator: *const c_void,
            asbd: NonNull<AudioStreamBasicDescription>,
            layout_size: usize,
            layout: *const c_void,
            cookie_size: usize,
            cookie: *const c_void,
            extensions: *const c_void,
            out: NonNull<*const CMFormatDescription>,
        ) -> i32;
        fn CMBlockBufferCreateWithMemoryBlock(
            structure_allocator: *const c_void,
            memory_block: *mut c_void,
            block_length: usize,
            block_allocator: *const c_void,
            custom_block_source: *const c_void,
            offset_to_data: usize,
            data_length: usize,
            flags: u32,
            out: NonNull<*mut CMBlockBuffer>,
        ) -> i32;
        fn CMBlockBufferReplaceDataBytes(source: *const c_void, destination: &CMBlockBuffer, offset: usize, length: usize) -> i32;
        fn CMAudioSampleBufferCreateReadyWithPacketDescriptions(
            allocator: *const c_void,
            data_buffer: &CMBlockBuffer,
            format: &CMFormatDescription,
            num_samples: isize,
            presentation_time: CMTime,
            packet_descriptions: *const c_void,
            out: NonNull<*mut CMSampleBuffer>,
        ) -> i32;
    }
    const BLOCK_ASSURE_MEMORY_NOW: u32 = 1;

    /// Times in microseconds: exact enough for any frame rate, and far from overflowing.
    fn time(at: Duration) -> CMTime {
        unsafe { CMTime::new(at.as_micros() as i64, 1_000_000) }
    }

    fn key(name: Option<&'static NSString>) -> Result<&'static NSString, String> {
        name.ok_or_else(|| "this Mac's AVFoundation lacks a setting the export needs".to_string())
    }

    fn dictionary(pairs: &[(&NSString, Retained<AnyObject>)]) -> Retained<NSDictionary<NSString, AnyObject>> {
        let keys: Vec<&NSString> = pairs.iter().map(|(key, _)| *key).collect();
        let values: Vec<&AnyObject> = pairs.iter().map(|(_, value)| &**value).collect();
        NSDictionary::from_slices(&keys, &values)
    }

    fn number(value: f64) -> Retained<AnyObject> {
        Retained::into_super(Retained::into_super(NSNumber::new_f64(value))).into()
    }

    fn integer(value: i64) -> Retained<AnyObject> {
        Retained::into_super(Retained::into_super(NSNumber::new_i64(value))).into()
    }

    pub struct MacWriter {
        writer: Retained<AVAssetWriter>,
        video: Retained<AVAssetWriterInput>,
        adaptor: Retained<AVAssetWriterInputPixelBufferAdaptor>,
        audio: Option<(Retained<AVAssetWriterInput>, *const CMFormatDescription, u16)>,
        width: usize,
        height: usize,
        path: std::path::PathBuf,
        sound_finished: bool,
    }

    // The writer is made, used and dropped on the encoder's own thread only.
    unsafe impl Send for MacWriter {}

    impl MacWriter {
        pub fn open(settings: &Settings) -> Result<MacWriter, String> {
            unsafe {
                let url = NSURL::fileURLWithPath(&NSString::from_str(&settings.path.to_string_lossy()));
                let writer = AVAssetWriter::assetWriterWithURL_fileType_error(&url, key(AVFileTypeMPEG4)?)
                    .map_err(|error| format!("the file could not be started: {}", error.localizedDescription()))?;
                let pixels = (settings.width as f64) * (settings.height as f64);
                let bitrate = settings.bitrate.map(f64::from).unwrap_or_else(|| (pixels * settings.fps * 0.12).clamp(1_000_000., 80_000_000.));
                let codec = match settings.codec {
                    Codec::H264 => key(AVVideoCodecTypeH264)?,
                    Codec::Hevc => key(AVVideoCodecTypeHEVC)?,
                };
                let compression = dictionary(&[(key(AVVideoAverageBitRateKey)?, number(bitrate))]);
                let video_settings = dictionary(&[
                    (key(AVVideoCodecKey)?, Retained::into_super(Retained::into_super(codec.retain())).into()),
                    (key(AVVideoWidthKey)?, integer(settings.width as i64)),
                    (key(AVVideoHeightKey)?, integer(settings.height as i64)),
                    (key(AVVideoCompressionPropertiesKey)?, Retained::into_super(Retained::into_super(compression)).into()),
                ]);
                let video = AVAssetWriterInput::assetWriterInputWithMediaType_outputSettings(key(AVMediaTypeVideo)?, Some(&video_settings));
                video.setExpectsMediaDataInRealTime(false);
                let source = dictionary(&[
                    (&NSString::from_str("PixelFormatType"), integer(kCVPixelFormatType_32BGRA as i64)),
                    (&NSString::from_str("Width"), integer(settings.width as i64)),
                    (&NSString::from_str("Height"), integer(settings.height as i64)),
                ]);
                let adaptor =
                    AVAssetWriterInputPixelBufferAdaptor::assetWriterInputPixelBufferAdaptorWithAssetWriterInput_sourcePixelBufferAttributes(&video, Some(&source));
                if !writer.canAddInput(&video) {
                    return Err(format!("this Mac cannot encode {}×{} in {:?}", settings.width, settings.height, settings.codec));
                }
                writer.addInput(&video);

                let audio = match settings.audio {
                    None => None,
                    Some((rate, channels)) => {
                        let channels = channels.clamp(1, 2);
                        let audio_settings = dictionary(&[
                            (key(AVFormatIDKey)?, integer(kAudioFormatMPEG4AAC as i64)),
                            (key(AVSampleRateKey)?, number(rate as f64)),
                            (key(AVNumberOfChannelsKey)?, integer(channels as i64)),
                            (key(AVEncoderBitRateKey)?, integer(if channels == 1 { 96_000 } else { 192_000 })),
                        ]);
                        let input = AVAssetWriterInput::assetWriterInputWithMediaType_outputSettings(key(AVMediaTypeAudio)?, Some(&audio_settings));
                        input.setExpectsMediaDataInRealTime(false);
                        if !writer.canAddInput(&input) {
                            return Err(format!("this Mac cannot encode sound at {rate} Hz with {channels} channels"));
                        }
                        writer.addInput(&input);
                        // What is handed in: packed f32, interleaved.
                        let mut asbd = AudioStreamBasicDescription {
                            mSampleRate: rate as f64,
                            mFormatID: kAudioFormatLinearPCM,
                            mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
                            mBytesPerPacket: 4 * channels as u32,
                            mFramesPerPacket: 1,
                            mBytesPerFrame: 4 * channels as u32,
                            mChannelsPerFrame: channels as u32,
                            mBitsPerChannel: 32,
                            mReserved: 0,
                        };
                        let mut format: *const CMFormatDescription = std::ptr::null();
                        let status = CMAudioFormatDescriptionCreate(
                            std::ptr::null(),
                            NonNull::from(&mut asbd),
                            0,
                            std::ptr::null(),
                            0,
                            std::ptr::null(),
                            std::ptr::null(),
                            NonNull::from(&mut format),
                        );
                        if status != 0 || format.is_null() {
                            return Err(format!("the sound's format could not be described ({status})"));
                        }
                        Some((input, format, channels))
                    }
                };
                if !writer.startWriting() {
                    let why = writer.error().map(|error| error.localizedDescription().to_string()).unwrap_or_default();
                    return Err(format!("the export could not start: {why}"));
                }
                writer.startSessionAtSourceTime(time(Duration::ZERO));
                Ok(MacWriter { writer, video, adaptor, audio, width: settings.width as usize, height: settings.height as usize, path: settings.path.clone(), sound_finished: false })
            }
        }

        fn failure(&self) -> String {
            unsafe {
                self.writer
                    .error()
                    .map(|error| error.localizedDescription().to_string())
                    .unwrap_or_else(|| "the encoder stopped".into())
            }
        }

        /// Waits until `input` takes more: an offline writer is never slower than a moment.
        fn wait(&self, input: &AVAssetWriterInput) -> Result<(), String> {
            let mut waited = 0;
            while !unsafe { input.isReadyForMoreMediaData() } {
                if unsafe { self.writer.status() } != AVAssetWriterStatus::Writing {
                    return Err(self.failure());
                }
                std::thread::sleep(Duration::from_millis(2));
                waited += 1;
                if waited > 15_000 {
                    let video = unsafe { self.video.isReadyForMoreMediaData() };
                    let audio = self.audio.as_ref().map(|(input, _, _)| unsafe { input.isReadyForMoreMediaData() });
                    return Err(format!("the encoder stopped taking frames (status {:?}, video ready {video}, audio ready {audio:?})", unsafe { self.writer.status() }));
                }
            }
            Ok(())
        }
    }

    impl super::Writer for MacWriter {
        fn frame_ready(&self) -> bool {
            unsafe { self.video.isReadyForMoreMediaData() }
        }

        fn end_sound(&mut self) {
            if let Some((input, _, _)) = &self.audio {
                unsafe { input.markAsFinished() };
                self.sound_finished = true;
            }
        }

        fn sound_ready(&self) -> bool {
            self.audio.as_ref().is_none_or(|(input, _, _)| unsafe { input.isReadyForMoreMediaData() })
        }

        fn frame(&mut self, bgra: &[u8], at: Duration) -> Result<(), String> {
            self.wait(&self.video).map_err(|error| format!("{error} at frame {at:?}"))?;
            unsafe {
                let pool = self.adaptor.pixelBufferPool().ok_or_else(|| self.failure())?;
                let mut buffer: *mut CVPixelBuffer = std::ptr::null_mut();
                let status = CVPixelBufferPoolCreatePixelBuffer(std::ptr::null(), &pool, NonNull::from(&mut buffer));
                if status != 0 || buffer.is_null() {
                    return Err(format!("no frame buffer could be had ({status})"));
                }
                let pixel = &*buffer;
                CVPixelBufferLockBaseAddress(pixel, 0);
                let base = CVPixelBufferGetBaseAddress(pixel) as *mut u8;
                let stride = CVPixelBufferGetBytesPerRow(pixel);
                let row = self.width * 4;
                for y in 0..self.height {
                    std::ptr::copy_nonoverlapping(bgra.as_ptr().add(y * row), base.add(y * stride), row);
                }
                CVPixelBufferUnlockBaseAddress(pixel, 0);
                let appended = self.adaptor.appendPixelBuffer_withPresentationTime(pixel, time(at));
                CFRelease(buffer as *const c_void);
                if !appended {
                    return Err(self.failure());
                }
            }
            Ok(())
        }

        fn sound(&mut self, samples: &[f32], at: Duration) -> Result<(), String> {
            let Some((input, format, channels)) = &self.audio else {
                return Err("this export has no sound".into());
            };
            if samples.is_empty() {
                return Ok(());
            }
            self.wait(input).map_err(|error| format!("{error} at sound {at:?}"))?;
            unsafe {
                let bytes = samples.len() * 4;
                let mut block: *mut CMBlockBuffer = std::ptr::null_mut();
                let status = CMBlockBufferCreateWithMemoryBlock(
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    bytes,
                    std::ptr::null(),
                    std::ptr::null(),
                    0,
                    bytes,
                    BLOCK_ASSURE_MEMORY_NOW,
                    NonNull::from(&mut block),
                );
                if status != 0 || block.is_null() {
                    return Err(format!("no sound buffer could be had ({status})"));
                }
                CMBlockBufferReplaceDataBytes(samples.as_ptr() as *const c_void, &*block, 0, bytes);
                let mut sample: *mut CMSampleBuffer = std::ptr::null_mut();
                let status = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
                    std::ptr::null(),
                    &*block,
                    &**format,
                    (samples.len() / *channels as usize) as isize,
                    time(at),
                    std::ptr::null(),
                    NonNull::from(&mut sample),
                );
                CFRelease(block as *const c_void);
                if status != 0 || sample.is_null() {
                    return Err(format!("the sound could not be packed ({status})"));
                }
                let appended = input.appendSampleBuffer(&*sample);
                CFRelease(sample as *const c_void);
                if !appended {
                    return Err(self.failure());
                }
            }
            Ok(())
        }

        fn finish(self: Box<Self>) -> Result<(), String> {
            unsafe {
                self.video.markAsFinished();
                if let Some((input, _, _)) = &self.audio
                    && !self.sound_finished
                {
                    input.markAsFinished();
                }
                let (done, finished) = std::sync::mpsc::channel::<()>();
                let block = block2::RcBlock::new(move || {
                    let _ = done.send(());
                });
                self.writer.finishWritingWithCompletionHandler(&block);
                finished.recv_timeout(Duration::from_secs(120)).map_err(|_| "the file took too long to finish".to_string())?;
                if self.writer.status() != AVAssetWriterStatus::Completed {
                    return Err(self.failure());
                }
            }
            Ok(())
        }

        fn cancel(self: Box<Self>) {
            unsafe { self.writer.cancelWriting() };
            let _ = std::fs::remove_file(&self.path);
        }
    }

    impl Drop for MacWriter {
        fn drop(&mut self) {
            if let Some((_, format, _)) = &self.audio {
                unsafe { CFRelease(*format as *const c_void) };
            }
        }
    }
}

/// The encoders scripts hold, by id.
thread_local! {
    static ENCODERS: std::cell::RefCell<std::collections::HashMap<String, Encoder>> = Default::default();
    static NEXT: std::cell::Cell<u64> = const { std::cell::Cell::new(1) };
}

fn settings_of(path: &str, options: Option<&HostValue>) -> Result<Settings, HostError> {
    let at = std::path::Path::new(path);
    if !at.is_absolute() {
        return Err(HostError::new("media.encode writes to a full path, such as one in Downloads"));
    }
    if !at.parent().is_some_and(std::path::Path::is_dir) {
        return Err(HostError::new(format!("the folder of {path} is not there")));
    }
    let number = |name: &str| options.and_then(|options| options.get(name)).and_then(HostValue::as_number);
    let width = number("width").ok_or_else(|| HostError::new("media.encode needs the video's `width`"))? as u32;
    let height = number("height").ok_or_else(|| HostError::new("media.encode needs the video's `height`"))? as u32;
    let fps = number("fps").unwrap_or(30.);
    if !(1. ..=120.).contains(&fps) {
        return Err(HostError::new(format!("fps is 1 to 120, not {fps}")));
    }
    let codec = match options.and_then(|options| options.get("codec")).and_then(HostValue::as_str) {
        None | Some("h264") => Codec::H264,
        Some("hevc") => Codec::Hevc,
        Some(other) => return Err(HostError::new(format!("the codec is \"h264\" or \"hevc\", not \"{other}\""))),
    };
    let audio = match options.and_then(|options| options.get("audio")) {
        None | Some(HostValue::Null) | Some(HostValue::Bool(false)) => None,
        Some(audio) => {
            let rate = audio.get("sampleRate").and_then(HostValue::as_number).unwrap_or(48_000.) as u32;
            let channels = audio.get("channels").and_then(HostValue::as_number).unwrap_or(2.) as u16;
            if !(8_000..=96_000).contains(&rate) || !(1..=2).contains(&channels) {
                return Err(HostError::new("sound is 8000 to 96000 samples a second, on 1 or 2 channels"));
            }
            Some((rate, channels))
        }
    };
    Ok(Settings { path: at.to_path_buf(), width, height, fps, codec, bitrate: number("bitrate").map(|rate| rate as u32), audio })
}

fn seconds(arguments: &gpui_shell::HostArguments, index: usize) -> Result<Duration, HostError> {
    let at = arguments.number(index)?;
    if !at.is_finite() || at < 0. {
        return Err(HostError::new("a time is a number of seconds from the start"));
    }
    Ok(Duration::from_secs_f64(at))
}

fn with<R>(id: &str, work: impl FnOnce(&mut Encoder) -> Result<R, String>) -> Result<R, HostError> {
    ENCODERS.with_borrow_mut(|encoders| {
        let encoder = encoders.get_mut(id).ok_or_else(|| HostError::new(format!("there is no export \"{id}\" (finished, or cancelled)")))?;
        work(encoder).map_err(HostError::new)
    })
}

/// A path to export to that is not taken: `name.mp4`, else `name 2.mp4`, … in the same folder.
pub fn free_path(path: &std::path::Path) -> std::path::PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let stem = path.file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_else(|| "Export".into());
    let extension = path.extension().map(|extension| extension.to_string_lossy().into_owned()).unwrap_or_else(|| "mp4".into());
    (2..)
        .map(|n| path.with_file_name(format!("{stem} {n}.{extension}")))
        .find(|candidate| !candidate.exists())
        .expect("a free name")
}

/// The size of an export's frames, for what composes into it.
pub(super) fn size_of(id: &str) -> Result<(u32, u32), HostError> {
    with(id, |encoder| Ok((encoder.settings.width, encoder.settings.height)))
}

/// Writes a frame of BGRA bytes into an export, from work that is not the script's own call.
pub(super) fn add_frame(id: &str, bgra: Vec<u8>, at: Duration) -> Result<(), String> {
    with(id, |encoder| encoder.frame(bgra, at)).map_err(|error| error.message().to_owned())
}

pub(super) fn functions(module: HostModule) -> HostModule {
    module
        .function("encode", |arguments| {
            let options = arguments.get(1);
            let wanted = std::path::PathBuf::from(arguments.string(0)?);
            let mut settings = settings_of(&wanted.to_string_lossy(), options)?;
            settings.path = free_path(&settings.path);
            let path = settings.path.to_string_lossy().into_owned();
            let encoder = Encoder::open(settings).map_err(HostError::new)?;
            let id = NEXT.with(|next| {
                let n = next.get();
                next.set(n + 1);
                format!("export-{n}")
            });
            ENCODERS.with_borrow_mut(|encoders| encoders.insert(id.clone(), encoder));
            Ok(HostValue::Object(vec![("id".into(), HostValue::Str(id)), ("path".into(), HostValue::Str(path))]))
        })
        .function("addFrame", |arguments| {
            let id = arguments.string(0)?.to_owned();
            let bytes = arguments.value(1)?.as_bytes().ok_or_else(|| HostError::new("media.addFrame takes the frame as bytes"))?.to_vec();
            let at = seconds(arguments, 2)?;
            let bgra = super::is_bgra(arguments.get(3))?;
            let mut bytes = bytes;
            if !bgra {
                super::swap_red_blue(&mut bytes);
            }
            with(&id, |encoder| encoder.frame(bytes, at))?;
            Ok(HostValue::Null)
        })
        .function("addPixels", |arguments| {
            // A picture made with `media.pixels`, written as the next frame without crossing into the script.
            let id = arguments.string(0)?.to_owned();
            let pixels = arguments.string(1)?;
            let at = seconds(arguments, 2)?;
            let bytes = super::picture_bytes(pixels).map_err(HostError::new)?;
            with(&id, |encoder| encoder.frame(bytes, at))?;
            Ok(HostValue::Null)
        })
        .function("addSound", |arguments| {
            let id = arguments.string(0)?.to_owned();
            let samples: Vec<f32> = match arguments.value(1)? {
                HostValue::Bytes(bytes) => bytes.chunks_exact(4).map(|four| f32::from_le_bytes([four[0], four[1], four[2], four[3]])).collect(),
                HostValue::Array(values) => values.iter().map(|value| value.as_number().unwrap_or(0.) as f32).collect(),
                other => return Err(HostError::new(format!("media.addSound takes a Float32Array's bytes, not {}", other.describe()))),
            };
            let at = seconds(arguments, 2)?;
            with(&id, |encoder| encoder.sound(samples, at))?;
            Ok(HostValue::Null)
        })
        .async_function("finish", |arguments| {
            let id = arguments.string(0)?.to_owned();
            let encoder = ENCODERS
                .with_borrow_mut(|encoders| encoders.remove(&id))
                .ok_or_else(|| HostError::new(format!("there is no export \"{id}\" (finished, or cancelled)")))?;
            let path = encoder.settings.path.to_string_lossy().into_owned();
            let frames = encoder.frames;
            let answered = encoder.finish();
            let (send, receive) = async_channel::bounded(1);
            std::thread::spawn(move || {
                let _ = send.send_blocking(answered.recv().unwrap_or_else(|_| Err("the export stopped".into())));
            });
            Ok(async move {
                receive.recv().await.map_err(|_| HostError::new("the export stopped"))?.map_err(HostError::new)?;
                Ok(HostValue::Object(vec![("path".into(), HostValue::Str(path)), ("frames".into(), frames.into())]))
            })
        })
        .function("cancel", |arguments| {
            let id = arguments.string(0)?;
            if let Some(encoder) = ENCODERS.with_borrow_mut(|encoders| encoders.remove(id)) {
                encoder.cancel();
            }
            Ok(HostValue::Null)
        })
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    /// Two seconds of a colour that changes every half second, with a tone in the second half, written and read back.
    #[test]
    fn an_export_plays_back_with_its_frames_and_sound() {
        let dir = std::env::temp_dir().join("spaces-media-test");
        std::fs::create_dir_all(&dir).expect("a folder");
        let path = dir.join("export.mp4");
        let _ = std::fs::remove_file(&path);
        let (width, height, fps) = (320u32, 180u32, 25.);
        let settings = Settings { path: path.clone(), width, height, fps, codec: Codec::H264, bitrate: None, audio: Some((48_000, 2)) };
        let mut encoder = Encoder::open(settings).expect("an encoder");
        // BGRA: blue, green, red, white.
        let colours = [[255u8, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255]];
        let started = std::time::Instant::now();
        for index in 0..50 {
            let colour = colours[index / 13 % 4];
            let frame: Vec<u8> = colour.repeat((width * height) as usize);
            encoder.frame(frame, Duration::from_secs_f64(index as f64 / fps)).expect("a frame");
        }
        // Silence for a second, then a second of a tone, in blocks of 1024 frames.
        let mut written = 0usize;
        while written < 96_000 {
            let block = 1024.min(96_000 - written);
            let mut samples = Vec::with_capacity(block * 2);
            for index in 0..block {
                let n = written + index;
                let value = if n >= 48_000 { (n as f32 * 440. * std::f32::consts::TAU / 48_000.).sin() * 0.5 } else { 0. };
                samples.push(value);
                samples.push(value);
            }
            if let Err(error) = encoder.sound(samples, Duration::from_secs_f64(written as f64 / 48_000.)) {
                panic!("sound at {written}: {error}");
            }
            written += block;
        }
        encoder.finish().recv().expect("an answer").expect("the file is written");
        eprintln!("2 s exported in {:?}, {} bytes", started.elapsed(), std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0));
        let path = path.to_string_lossy().into_owned();

        // Read back: the colour of a frame in each part (RGBA from the reader), and the sound's peaks.
        let expect = [(0.2, [0u8, 0, 255]), (0.7, [0, 255, 0]), (1.2, [255, 0, 0]), (1.8, [255, 255, 255])];
        for (at, rgb) in expect {
            let frame = super::super::reader::frame(&path, Duration::from_secs_f64(at), None, false).expect("a frame back");
            assert_eq!((frame.width, frame.height), (width, height));
            let middle = ((height / 2 * width + width / 2) * 4) as usize;
            let got = &frame.bytes[middle..middle + 3];
            for channel in 0..3 {
                assert!((got[channel] as i32 - rgb[channel] as i32).abs() < 24, "at {at}s the colour is {got:?}, not {rgb:?}");
            }
        }
        // Twenty parts: the first second silent (but for the encoder's own lead-in at its very edge), the second loud.
        let read = super::super::reader::peaks_of(&path, 20).expect("peaks");
        assert!(read[1..9].iter().all(|peak| *peak < 0.02), "the first second is silent: {read:?}");
        assert!(read[11..19].iter().all(|peak| *peak > 0.3), "the second is the tone: {read:?}");
    }

    #[test]
    fn an_export_refuses_what_it_cannot_write() {
        let dir = std::env::temp_dir().join("spaces-media-test");
        std::fs::create_dir_all(&dir).expect("a folder");
        let odd = Settings { path: dir.join("odd.mp4"), width: 321, height: 180, fps: 30., codec: Codec::H264, bitrate: None, audio: None };
        assert!(Encoder::open(odd).is_err(), "odd sides are refused");
        let mut encoder = Encoder::open(Settings { path: dir.join("cancelled.mp4"), width: 64, height: 64, fps: 30., codec: Codec::H264, bitrate: None, audio: None }).expect("an encoder");
        assert!(encoder.frame(vec![0; 10], Duration::ZERO).is_err(), "a frame of the wrong size is refused");
        assert!(encoder.sound(vec![0.; 4], Duration::ZERO).is_err(), "sound without sound is refused");
        encoder.cancel();
        std::thread::sleep(Duration::from_millis(300));
        assert!(!dir.join("cancelled.mp4").exists(), "a cancelled export leaves no file");
    }
}

#[cfg(all(test, target_os = "macos"))]
mod editor_pattern_tests {
    use super::*;

    /// What an editor does: each clip's sound in one piece, then its frames one by one.
    #[test]
    fn sound_in_long_pieces_ahead_of_the_frames() {
        let dir = std::env::temp_dir().join("spaces-media-test");
        std::fs::create_dir_all(&dir).expect("a folder");
        let path = dir.join("pieces.mp4");
        let _ = std::fs::remove_file(&path);
        let (width, height, fps) = (640u32, 360u32, 30.);
        let settings = Settings { path: path.clone(), width, height, fps, codec: Codec::H264, bitrate: None, audio: Some((48_000, 2)) };
        let mut encoder = Encoder::open(settings).expect("an encoder");
        let frame: Vec<u8> = [40u8, 80, 120, 255].repeat((width * height) as usize);
        let mut index = 0usize;
        for (start, end) in [(0., 5.), (5., 9.), (9., 13.)] {
            let frames = ((end - start) * 48_000f64) as usize;
            encoder.sound(vec![0.1f32; frames * 2], Duration::from_secs_f64(start)).expect("sound");
            while (index as f64) / fps < end {
                encoder.frame(frame.clone(), Duration::from_secs_f64(index as f64 / fps)).expect("a frame");
                index += 1;
            }
        }
        encoder.finish().recv().expect("an answer").expect("the file is written");
        let probe = super::super::reader::demux_duration(&path.to_string_lossy()).expect("probe").as_secs_f64();
        assert!((probe - 13.).abs() < 0.1, "13 s long, not {probe}");
    }
}
