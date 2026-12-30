use audiolib::audio_buffer::AudioBuffer;
use audiolib::audio_parse::{read_wav_file, write_wav_file};
use audiolib::audio_transform::AudioTransform;
use audiolib::layout::Channels;
use rstest::rstest;
use std::path::PathBuf;

const SAMPLE_RATE: f32 = 44_100.0;
// One 16-bit step, plus float rounding.
const TOLERANCE: f32 = 1.5 / i16::MAX as f32;

fn sine(channels: Channels) -> AudioBuffer {
    let samples = (0..4_410)
        .map(|i| 0.4 * (i as f32 * 220.0 * std::f32::consts::TAU / SAMPLE_RATE).sin())
        .collect();
    AudioBuffer {
        samples,
        channels,
        sample_rate: SAMPLE_RATE,
    }
}

fn temp_wav(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("audiolib-{}-{name}.wav", std::process::id()))
}

#[rstest]
#[case("mono", Channels::Mono, 1.0)]
#[case("stereo", Channels::Stereo, 1.0)]
#[case("gain", Channels::Stereo, 1.5)]
#[case("clipped", Channels::Stereo, 20.0)]
pub fn wav_round_trip_keeps_the_audio(
    #[case] name: &str,
    #[case] channels: Channels,
    #[case] gain: f32,
) {
    let path = temp_wav(name);
    let written = sine(channels).gain(gain);

    write_wav_file(&written, &path).expect("write");
    let read = read_wav_file(&path);
    let _ = std::fs::remove_file(&path);
    let read = read.expect("read");

    assert_eq!(read.sample_rate, written.sample_rate);
    assert_eq!(
        std::mem::discriminant(&read.channels),
        std::mem::discriminant(&written.channels)
    );
    assert_eq!(read.samples.len(), written.samples.len());
    for (read, written) in read.samples.iter().zip(&written.samples) {
        // Samples past full scale are stored clipped.
        assert!((read - written.clamp(-1.0, 1.0)).abs() <= TOLERANCE);
    }
}
