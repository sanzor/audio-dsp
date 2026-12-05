pub mod audio_player_actor;
pub mod region_sets;
#[cfg(test)]
pub mod tests;
pub mod tracks;
#[cfg(test)]
pub use tests as user_actor_test;

#[derive(Debug)]
pub enum AudioPlayerInternalMessage {
    Play,
    Pause,
    Seek { position: u32 },
    Stop,
}
pub struct AudioPlayerResult {}
