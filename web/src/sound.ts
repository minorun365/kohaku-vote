// 太鼓・拍子木・鐘の音。音源ファイルは使わず、その場で合成する
let context: AudioContext | undefined;
let drumrollTimer: number | undefined;
let lastBellAt = -Infinity;

/** ブラウザは、画面を押したときにしか音を出し始められない */
export function unlockAudio(): void {
  context ??= new AudioContext();
  void context.resume();
}

/** iPhone で、同じ端末で流している配信の音を止めずに重ねる。対応していない端末では何もしない */
export function mixWithOtherAudio(): void {
  const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
  if (audioSession) audioSession.type = 'ambient';
}

function fadeOut(audio: AudioContext, volume: number, seconds: number): GainNode {
  const gain = audio.createGain();
  gain.gain.setValueAtTime(volume, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + seconds);
  gain.connect(audio.destination);
  return gain;
}

type Tone = { frequency: number; seconds: number; volume: number; type?: OscillatorType; slideTo?: number };

function playTone({ frequency, seconds, volume, type = 'sine', slideTo }: Tone): void {
  if (!context) return;
  const start = context.currentTime;
  const oscillator = context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  if (slideTo) oscillator.frequency.exponentialRampToValueAtTime(slideTo, start + seconds);
  oscillator.connect(fadeOut(context, volume, seconds));
  oscillator.start(start);
  oscillator.stop(start + seconds);
}

/** 打った瞬間の、こもった雑音 */
function playThud({ seconds, volume, cutoff }: { seconds: number; volume: number; cutoff: number }): void {
  if (!context) return;
  const buffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  source.buffer = buffer;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  source.connect(filter).connect(fadeOut(context, volume, seconds));
  source.start();
}

export function playTaiko(volume = 0.7): void {
  playTone({ frequency: 130, slideTo: 48, seconds: 0.35, volume });
  playThud({ seconds: 0.06, volume: volume * 0.3, cutoff: 900 });
}

/** 数えるたびに少しずつ高くなる、拍子木の音 */
export function playWoodblock(count: number): void {
  playTone({ frequency: 620 + (count % 10) * 40, seconds: 0.09, volume: 0.22, type: 'square' });
}

/** 鐘の音に混ざる高さ・大きさ・長さ */
const BELL_PARTIALS = [
  { frequency: 82, volume: 1, seconds: 6 },
  { frequency: 164, volume: 0.55, seconds: 4.5 },
  { frequency: 221, volume: 0.4, seconds: 3.2 },
  { frequency: 333, volume: 0.25, seconds: 2 },
  { frequency: 451, volume: 0.16, seconds: 1.2 },
];

type Bell = {
  volume?: number;
  /** 続けて呼ばれても音が重なりすぎないよう、この秒数に1回まで鳴らす */
  minInterval?: number;
  /** スマホのスピーカーは低い音が出ないので、高く短い鐘にする */
  pitch?: number;
};

export function playBell({ volume = 0.5, minInterval = 1.2, pitch = 1 }: Bell = {}): void {
  if (!context || context.currentTime - lastBellAt < minInterval) return;
  lastBellAt = context.currentTime;
  for (const partial of BELL_PARTIALS) {
    const tone = {
      frequency: partial.frequency * pitch,
      seconds: partial.seconds / Math.sqrt(pitch),
      volume: volume * partial.volume,
    };
    playTone(tone);
    // わずかに高さの違う音を重ねて、うなりを出す
    playTone({ ...tone, frequency: tone.frequency * 1.006, volume: tone.volume * 0.6 });
  }
  playThud({ seconds: 0.05, volume: volume * 0.4, cutoff: 600 * pitch });
}

export function startDrumroll(): void {
  if (drumrollTimer !== undefined) return;
  let beat = 0;
  drumrollTimer = window.setInterval(() => {
    playTaiko(0.16 + 0.1 * ((beat % 8) / 8));
    beat++;
  }, 85);
}

export function stopDrumroll(): void {
  clearInterval(drumrollTimer);
  drumrollTimer = undefined;
}
