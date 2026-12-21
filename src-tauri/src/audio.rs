// Plays the app's sounds from this process instead of WebView2's.
//
// Sounds played by the webview come out of a msedgewebview2.exe child, so
// Windows lists them under "Microsoft Edge WebView2" with Edge's icon - and
// the Settings app's per-app volume page takes the icon from the process,
// with no way to override it. The frontend still synthesizes every sound (an
// OfflineAudioContext, see sound.js) but hands the rendered samples here, so
// the audio session belongs to meso-watch.exe and shows its name and icon.
//
// A worker thread owns the output device. Each sound plays on a named channel
// (one per timer, plus the settings preview): a new sound on a channel cuts
// off that channel's previous one. The device is opened on demand and closed
// again once nothing has played for a while - an open stream would keep
// Windows from going to sleep.

use std::collections::HashMap;
use std::num::NonZero;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use rodio::buffer::SamplesBuffer;
use rodio::{DeviceSinkBuilder, MixerDeviceSink, Player};

const IDLE_CLOSE_AFTER: Duration = Duration::from_secs(5);
const POLL_INTERVAL: Duration = Duration::from_millis(500);

enum Command {
    Play { channel: String, channels: NonZero<u16>, sample_rate: NonZero<u32>, samples: Vec<f32> },
    Stop { channel: String },
}

static COMMANDS: OnceLock<Sender<Command>> = OnceLock::new();

pub fn start() {
    let (sender, receiver) = channel();
    if COMMANDS.set(sender).is_ok() {
        std::thread::spawn(move || worker(receiver));
    }
}

fn send(command: Command) -> Result<(), String> {
    COMMANDS.get().ok_or("audio not started")?.send(command).map_err(|_| "audio thread gone".into())
}

// Raw body: the sound's samples as little-endian f32, interleaved by channel.
// Headers: x-channel (the channel name), x-channels, x-sample-rate.
#[tauri::command]
pub fn play_sound(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw sample data".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let channels = header("x-channels").parse().ok().and_then(NonZero::new).ok_or("bad x-channels")?;
    let sample_rate = header("x-sample-rate").parse().ok().and_then(NonZero::new).ok_or("bad x-sample-rate")?;
    let samples = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    send(Command::Play { channel: header("x-channel").to_owned(), channels, sample_rate, samples })
}

#[tauri::command]
pub fn stop_sound(channel: String) -> Result<(), String> {
    send(Command::Stop { channel })
}

fn worker(commands: Receiver<Command>) {
    let mut device: Option<MixerDeviceSink> = None;
    // Dropping a Player stops its sound.
    let mut players: HashMap<String, Player> = HashMap::new();
    let mut last_sound = Instant::now();

    loop {
        let command = if device.is_some() {
            match commands.recv_timeout(POLL_INTERVAL) {
                Ok(command) => Some(command),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        } else {
            match commands.recv() {
                Ok(command) => Some(command),
                Err(_) => return,
            }
        };

        match command {
            Some(Command::Play { channel, channels, sample_rate, samples }) => {
                players.remove(&channel);
                if device.is_none() {
                    match DeviceSinkBuilder::open_default_sink() {
                        Ok(mut opened) => {
                            opened.log_on_drop(false);
                            device = Some(opened);
                        }
                        Err(error) => {
                            eprintln!("failed to open audio device: {error}");
                            continue;
                        }
                    }
                }
                let Some(opened) = &device else { continue };
                let player = Player::connect_new(opened.mixer());
                player.append(SamplesBuffer::new(channels, sample_rate, samples));
                players.insert(channel, player);
                last_sound = Instant::now();
            }
            Some(Command::Stop { channel }) => {
                players.remove(&channel);
            }
            None => {}
        }

        players.retain(|_, player| !player.empty());
        if !players.is_empty() {
            last_sound = Instant::now();
        } else if device.is_some() && last_sound.elapsed() >= IDLE_CLOSE_AFTER {
            device = None;
        }
    }
}
