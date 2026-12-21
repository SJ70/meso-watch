import { isCustomSoundId, getCustomSoundBuffer } from "./customSounds.js";

function scheduleTone(audioContext, { frequency, type = "sine", startTime, duration, peakGain }) {
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(peakGain, startTime);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}

function scheduleSweep(audioContext, { startFrequency, endFrequency, type = "sawtooth", startTime, duration, peakGain }) {
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(startFrequency, startTime);
  oscillator.frequency.linearRampToValueAtTime(endFrequency, startTime + duration);
  gain.gain.setValueAtTime(peakGain, startTime);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}

// Schedules [offsetSeconds, value] points on an AudioParam: jumps to the
// first value at startTime, then ramps linearly through the rest.
function automate(param, points, startTime) {
  const [[, firstValue], ...rest] = points;
  param.setValueAtTime(firstValue, startTime);
  rest.forEach(([offset, value]) => param.linearRampToValueAtTime(value, startTime + offset));
}

// A more expressive tone than scheduleTone: pitch curve, optional vibrato,
// and an attack/hold/release envelope instead of an instant-on exponential decay.
function scheduleVoice(audioContext, { type = "sawtooth", frequencies, startTime, duration, peakGain, attack = 0.01, release = duration - attack, vibrato }) {
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = type;
  automate(oscillator.frequency, frequencies, startTime);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  const endTime = startTime + duration;
  gain.gain.setValueAtTime(0.001, startTime);
  gain.gain.exponentialRampToValueAtTime(peakGain, startTime + attack);
  gain.gain.setValueAtTime(peakGain, endTime - release);
  gain.gain.exponentialRampToValueAtTime(0.001, endTime);
  if (vibrato) {
    const lfo = audioContext.createOscillator();
    const lfoGain = audioContext.createGain();
    lfo.frequency.value = vibrato.rate;
    lfoGain.gain.value = vibrato.depth;
    lfo.connect(lfoGain);
    lfoGain.connect(oscillator.frequency);
    lfo.start(startTime);
    lfo.stop(endTime);
  }
  oscillator.start(startTime);
  oscillator.stop(endTime);
}

function scheduleNoise(audioContext, { startTime, duration, peakGain, filter }) {
  const buffer = audioContext.createBuffer(1, Math.ceil(audioContext.sampleRate * duration), audioContext.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  const biquad = audioContext.createBiquadFilter();
  biquad.type = filter.type;
  biquad.frequency.value = filter.frequency;
  biquad.Q.value = filter.Q ?? 1;
  const gain = audioContext.createGain();
  source.connect(biquad);
  biquad.connect(gain);
  gain.connect(audioContext.destination);
  gain.gain.setValueAtTime(peakGain, startTime);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
  source.start(startTime);
  source.stop(startTime + duration);
}

// keys must match the ids in ALARM_TYPES in constants.js
const ALARM_PATTERNS = {
  beep(audioContext, peakGain) {
    scheduleTone(audioContext, { frequency: 660, type: "sine", startTime: audioContext.currentTime, duration: 0.5, peakGain });
  },
  chime(audioContext, peakGain) {
    const now = audioContext.currentTime;
    scheduleTone(audioContext, { frequency: 523.25, type: "sine", startTime: now, duration: 0.35, peakGain });
    scheduleTone(audioContext, { frequency: 784, type: "sine", startTime: now + 0.18, duration: 0.4, peakGain });
  },
  alert(audioContext, peakGain) {
    const now = audioContext.currentTime;
    [0, 0.18, 0.36].forEach((offset) => {
      scheduleTone(audioContext, { frequency: 880, type: "square", startTime: now + offset, duration: 0.12, peakGain: peakGain * 0.7 });
    });
  },
  bell(audioContext, peakGain) {
    scheduleTone(audioContext, { frequency: 988, type: "triangle", startTime: audioContext.currentTime, duration: 0.9, peakGain });
  },
  ping(audioContext, peakGain) {
    scheduleTone(audioContext, { frequency: 1200, type: "sine", startTime: audioContext.currentTime, duration: 0.15, peakGain });
  },
  double(audioContext, peakGain) {
    const now = audioContext.currentTime;
    scheduleTone(audioContext, { frequency: 660, type: "sine", startTime: now, duration: 0.15, peakGain });
    scheduleTone(audioContext, { frequency: 660, type: "sine", startTime: now + 0.22, duration: 0.15, peakGain });
  },
  arpeggio(audioContext, peakGain) {
    const now = audioContext.currentTime;
    [440, 554.37, 659.25].forEach((frequency, index) => {
      scheduleTone(audioContext, { frequency, type: "triangle", startTime: now + index * 0.12, duration: 0.2, peakGain });
    });
  },
  siren(audioContext, peakGain) {
    const now = audioContext.currentTime;
    scheduleSweep(audioContext, { startFrequency: 440, endFrequency: 880, type: "sawtooth", startTime: now, duration: 0.3, peakGain: peakGain * 0.6 });
    scheduleSweep(audioContext, { startFrequency: 880, endFrequency: 440, type: "sawtooth", startTime: now + 0.3, duration: 0.3, peakGain: peakGain * 0.6 });
  },
  whistle(audioContext, peakGain) {
    // Referee whistle "삐이익": one long blast of a high sine whose fast,
    // deep vibrato is the rattling pea inside the whistle, over a little
    // breathy noise.
    const now = audioContext.currentTime;
    const duration = 0.6;
    scheduleVoice(audioContext, {
      type: "sine",
      frequencies: [[0, 2600], [0.03, 2800]],
      startTime: now,
      duration,
      peakGain: peakGain * 0.6,
      attack: 0.01,
      release: 0.04,
      vibrato: { rate: 32, depth: 90 },
    });
    scheduleNoise(audioContext, { startTime: now, duration, peakGain: peakGain * 0.12, filter: { type: "bandpass", frequency: 2800, Q: 3 } });
  },
};

// A registered sound (see customSounds.js) plays its decoded file at the
// volume level as-is (100% = the file's own loudness), unlike the synthesized
// patterns, which are scaled down to a comfortable peak. Returns false if the
// sound isn't available (e.g. deleted), so the caller can fall back.
function playCustomSound(audioContext, alarmType, level) {
  const buffer = getCustomSoundBuffer(alarmType);
  if (!buffer) return false;
  const source = audioContext.createBufferSource();
  const gain = audioContext.createGain();
  source.buffer = buffer;
  gain.gain.value = level / 100;
  source.connect(gain);
  gain.connect(audioContext.destination);
  source.start();
  return true;
}

function playAlarmType(audioContext, level, alarmType) {
  if (isCustomSoundId(alarmType) && playCustomSound(audioContext, alarmType, level)) return;
  const pattern = ALARM_PATTERNS[alarmType] || ALARM_PATTERNS.beep;
  pattern(audioContext, 0.5 * (level / 100));
}

// A timer's alarm repeats every second (and restarts when the timer finishes
// again mid-alarm), but its sound can run longer than that - a registered
// sound especially. Each new play on a channel (one per timer, plus the
// settings preview) cuts off that channel's previous play, whatever the
// sound, so a timer's alarm never piles up on itself. Separate timers ringing
// at once still overlap - those are separate alerts.
//
// The desktop app renders each sound offline and plays the samples from its
// own process (see playSound in desktop-api.js) so Windows' volume mixer
// shows the app rather than WebView2; the web version plays it here, one
// AudioContext per play, closed to cut it off.
const PREVIEW_CHANNEL = "preview";
const RENDER_SAMPLE_RATE = 48000;
// Long enough for every synthesized pattern (the longest, bell, is 0.9s).
const PATTERN_SECONDS = 1;

const channelContexts = new Map(); // channel -> AudioContext (web)
// channel -> number of plays/stops so far (desktop): a render that finishes
// after a newer play or stop on its channel is dropped, not played late.
const channelGenerations = new Map();
let anonymousChannels = 0;

function playOnChannel(channel, level, alarmType) {
  if (window.desktopAPI?.playSound) {
    const generation = (channelGenerations.get(channel) ?? 0) + 1;
    channelGenerations.set(channel, generation);
    renderAlarm(level, alarmType)
      .then((buffer) => {
        if (channelGenerations.get(channel) !== generation) return;
        return window.desktopAPI.playSound(channel, interleave(buffer), buffer.numberOfChannels, buffer.sampleRate);
      })
      .catch((error) => console.error("failed to play sound", error));
    return;
  }
  if (typeof AudioContext === "undefined") return;
  stopChannel(channel);
  const audioContext = new AudioContext();
  channelContexts.set(channel, audioContext);
  playAlarmType(audioContext, level, alarmType);
}

function stopChannel(channel) {
  if (window.desktopAPI?.stopSound) {
    if (!channelGenerations.has(channel)) return;
    channelGenerations.set(channel, channelGenerations.get(channel) + 1);
    window.desktopAPI.stopSound(channel).catch(() => {});
    return;
  }
  channelContexts.get(channel)?.close();
  channelContexts.delete(channel);
}

function renderAlarm(level, alarmType) {
  const custom = isCustomSoundId(alarmType) ? getCustomSoundBuffer(alarmType) : null;
  const seconds = custom ? custom.duration : PATTERN_SECONDS;
  const channels = custom ? Math.min(custom.numberOfChannels, 2) : 1;
  const length = Math.max(1, Math.ceil(seconds * RENDER_SAMPLE_RATE));
  const audioContext = new OfflineAudioContext(channels, length, RENDER_SAMPLE_RATE);
  playAlarmType(audioContext, level, alarmType);
  return audioContext.startRendering();
}

function interleave(buffer) {
  const channels = buffer.numberOfChannels;
  if (channels === 1) return buffer.getChannelData(0);
  const data = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
  const samples = new Float32Array(buffer.length * channels);
  for (let frame = 0; frame < buffer.length; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) samples[frame * channels + channel] = data[channel][frame];
  }
  return samples;
}

export function playNotifySound(level, alarmType = "beep", channel = null) {
  if (level === 0) return;
  // Header-safe, and never the same as another timer's or the preview's.
  const key = channel === null ? `once-${(anonymousChannels += 1)}` : `timer-${encodeURIComponent(channel)}`;
  playOnChannel(key, level, alarmType);
}

// Settings-modal sliders/selects call this to preview a sound as the user
// adjusts them; each preview cuts off the previous one, so quick successive
// changes don't stack overlapping sounds.
// Also used when the user leaves the alarm settings page, so a long
// registered sound doesn't keep going.
export function stopAlarmPreview() {
  stopChannel(PREVIEW_CHANNEL);
}
export function previewAlarmSound(level, alarmType = "beep") {
  stopAlarmPreview();
  if (level === 0) return;
  playOnChannel(PREVIEW_CHANNEL, level, alarmType);
}

export function effectiveVolume(masterVolume, timerVolume) {
  return Math.round(masterVolume * (timerVolume / 100));
}

// onBeep fires with every sound - the caller hangs the bounce and blink off
// it, so all three come from the same tick and stay in step.
// onStateChange(restarted) fires whenever timer.remainingAlarmCount changes
// (the card's .is-alarming state is driven off remainingAlarmCount > 0).
// restarted is true only on the call that (re)seeds remainingAlarmCount to
// maxRepeats.
export function notifyDone(timer, getMasterVolume, onBeep, maxRepeats, onStateChange) {
  // Read timer.volume/alarmType and the master volume fresh on every beep,
  // not just once at start, so changing the volume while the alarm is
  // already repeating takes effect on the next beep instead of the next timer.
  const play = () => {
    playNotifySound(effectiveVolume(getMasterVolume(), timer.volume), timer.alarmType, timer.id);
    onBeep?.();
  };
  // If a previous alarm cycle is still counting down (e.g. auto-restart
  // finished the timer again before the last alarm finished repeating),
  // just refresh the remaining count onto the existing interval instead of
  // starting a second one - two intervals both decrementing/playing would
  // double up beeps and desync the blink from the actual remaining count.
  const alreadyRunning = Boolean(timer.alarmIntervalId);
  timer.remainingAlarmCount = maxRepeats;
  onStateChange?.(true);
  play();
  if (alreadyRunning) return;
  timer.alarmIntervalId = setInterval(() => {
    timer.remainingAlarmCount -= 1;
    if (timer.remainingAlarmCount <= 0) {
      stopAlarm(timer);
      onStateChange?.(false);
      return;
    }
    play();
    onStateChange?.(false);
  }, 1000);
}

export function stopAlarm(timer) {
  clearInterval(timer.alarmIntervalId);
  timer.alarmIntervalId = null;
  timer.remainingAlarmCount = 0;
}
