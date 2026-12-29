pub mod audio_player_actor;
pub mod region_sets;
#[cfg(test)]
pub mod test_support;
pub mod tracks;

#[derive(Debug)]
pub enum AudioPlayerInternalMessage {
    Play,
    Pause,
    Seek { position: u32 },
    Stop,
}
pub struct AudioPlayerResult {}
