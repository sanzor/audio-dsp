use core::panic;
use std::{
    collections::VecDeque,
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex},
    time::Duration,
};

use audiolib::Channels;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use crate::AudioFrame;

use super::AudioSink;

pub struct CpalSink {
    _device: cpal::Device,
    _host: cpal::Host,
    config: cpal::StreamConfig,
    buffer: Arc<Mutex<VecDeque<f32>>>,
}
impl CpalSink {
    pub fn channels(&self) -> Channels {
        match self.config.channels {
            1 => Channels::Mono,
            2 => Channels::Stereo,
            _ => panic!("Invalid sample rate"),
        }
    }

    pub fn new() -> Result<CpalSink, String> {
        let buffer = Arc::new(Mutex::new(VecDeque::new()));
        let buffer_clone = Arc::clone(&buffer);
        let host = cpal::default_host();
        let dev = match host.default_output_device() {
            Some(dev) => dev,
            None => return Err("no default audio output device".to_string()),
        };
        let config = dev
            .default_output_config()
            .map_err(|_e| "e".to_string())?
            .config();
        let stream = dev
            .build_output_stream(
                &config,
                move |data: &mut [f32], _| {
                    // A poisoned lock only means another thread panicked
                    // mid-push; the queued samples are still usable.
                    let mut buf = match buffer_clone.lock() {
                        Ok(buf) => buf,
                        Err(poisoned) => poisoned.into_inner(),
                    };
                    for sample in data.iter_mut() {
                        *sample = buf.pop_front().unwrap_or(0.0);
                    }
                },
                |_e| {},
                Some(Duration::from_micros(1000)),
            )
            .map(|st| {
                let _ = st.play();
                CpalSink {
                    config,
                    _host: host,
                    buffer,
                    _device: dev,
                }
            })
            .map_err(|e| format!("Could not build stream due to : {e}"));

        stream
    }
}
#[async_trait::async_trait]
impl AudioSink for CpalSink {
    fn write_frame<'a>(
        &'a mut self,
        frame: AudioFrame,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            let mut buf = self.buffer.lock().map_err(|e| e.to_string())?;
            buf.extend(frame);
            Ok(())
        })
    }
}
unsafe impl Send for CpalSink {}
unsafe impl Sync for CpalSink {}
