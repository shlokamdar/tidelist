// Reads what is playing from the Windows system media session and presses its
// previous, play/pause and next buttons.
//
// stdout: one JSON object per line, only when something changed.
// stdin:  "prev", "toggle" or "next", one per line. Exits when stdin closes.
// Nothing is written to disk, logged or sent anywhere else.
#![cfg_attr(windows, windows_subsystem = "windows")]

use std::io::{self, BufRead, Write};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::Duration;

mod text;
use text::{base64, quote};
use windows::core::Result;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

const POLL: Duration = Duration::from_millis(1000);
const MAX_ART: u64 = 4 * 1024 * 1024;

#[derive(Default, PartialEq, Clone)]
struct Song {
    title: String,
    artist: String,
    playing: bool,
    prev: bool,
    toggle: bool,
    next: bool,
    art: Vec<u8>,
}

fn read_art(source: &IRandomAccessStreamReference) -> Result<Vec<u8>> {
    let stream = source.OpenReadAsync()?.join()?;
    let size = stream.Size()?;
    if size == 0 || size > MAX_ART {
        return Ok(Vec::new());
    }
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let loaded = reader.LoadAsync(size as u32)?.join()?;
    let mut bytes = vec![0u8; loaded as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

fn read_song(session: &Session, before: Option<&Song>, polls: &mut u32) -> Result<Song> {
    let info = session.GetPlaybackInfo()?;
    let playing = info.PlaybackStatus()? == Status::Playing;
    let can = info.Controls()?;
    let props = session.TryGetMediaPropertiesAsync()?.join()?;
    let title = props.Title()?.to_string_lossy();
    let artist = props.Artist()?.to_string_lossy();
    // Art often arrives a little after the title, so read it every time for the
    // first 10 seconds of a song and then only now and then.
    let same = before.filter(|b| b.title == title && b.artist == artist);
    *polls = if same.is_some() { *polls + 1 } else { 0 };
    let art = match same {
        Some(b) if *polls > 10 && *polls % 15 != 0 => b.art.clone(),
        // No art, or art that cannot be read, simply means no picture.
        _ => props.Thumbnail().and_then(|t| read_art(&t)).unwrap_or_default(),
    };
    Ok(Song {
        title,
        artist,
        playing,
        prev: can.IsPreviousEnabled()?,
        toggle: can.IsPlayPauseToggleEnabled()?
            || if playing { can.IsPauseEnabled()? } else { can.IsPlayEnabled()? },
        next: can.IsNextEnabled()?,
        art,
    })
}

fn press(session: &Session, command: &str) -> Result<()> {
    match command {
        "prev" => session.TrySkipPreviousAsync()?.join()?,
        "next" => session.TrySkipNextAsync()?.join()?,
        "toggle" => {
            if session.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing {
                session.TryPauseAsync()?.join()?
            } else {
                session.TryPlayAsync()?.join()?
            }
        }
        _ => false,
    };
    Ok(())
}

fn to_json(song: &Option<Song>) -> String {
    match song {
        None => "{\"song\":null}".into(),
        Some(s) => format!(
            "{{\"song\":{{\"title\":{},\"artist\":{},\"playing\":{},\"prev\":{},\"toggle\":{},\"next\":{},\"art\":\"{}\"}}}}",
            quote(&s.title), quote(&s.artist), s.playing, s.prev, s.toggle, s.next, base64(&s.art)
        ),
    }
}

fn main() {
    let (tx, commands) = channel::<String>();
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(|l| l.ok()) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });

    let Ok(manager) = Manager::RequestAsync().and_then(|m| m.join()) else {
        std::process::exit(1);
    };
    let mut last: Option<Option<Song>> = None;
    let mut polls = 0;
    loop {
        // The session Windows itself marks as current.
        let session = manager.GetCurrentSession().ok();
        let song = session.as_ref().and_then(|s| {
            read_song(s, last.as_ref().and_then(|l| l.as_ref()), &mut polls).ok()
        });
        if last.as_ref() != Some(&song) {
            let mut out = io::stdout().lock();
            if writeln!(out, "{}", to_json(&song)).and_then(|_| out.flush()).is_err() {
                return;
            }
            last = Some(song);
        }
        match commands.recv_timeout(POLL) {
            Ok(command) => {
                if let Some(s) = &session {
                    let _ = press(s, command.trim());
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return, // the widget has quit
        }
    }
}
