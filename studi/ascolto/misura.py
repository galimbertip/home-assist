"""Misura il riconoscimento delle telefonate recitate, tutto in locale e con voci sintetiche.

Uso: python misura.py <cartella modelli> <telefonate.json> <uscita.json> <tiny|base|small|parakeet|audio> <pulito|vivavoce|difficile>
Serve `pip install sherpa-onnx numpy` e i modelli elencati in README.md.
Le registrazioni si creano una volta sola e si riusano: tutti i motori sentono lo stesso audio.
Nessuna di queste cose fa parte dell'app.
"""
import json, os, sys, time
import numpy as np
import sherpa_onnx as so

models, calls, out, size, condition = sys.argv[1:]
RATE = 16000
rng = np.random.default_rng(7)

def voice(name):
    d = f"{models}/vits-piper-it_IT-{name}"
    return so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(num_threads=1, vits=so.OfflineTtsVitsModelConfig(
        model=f"{d}/it_IT-{name}.onnx", tokens=f"{d}/tokens.txt", data_dir=f"{d}/espeak-ng-data"))))
voices = []

def say(v, text):
    if not voices: voices.extend([voice("riccardo-x_low"), voice("paola-medium")])
    a = voices[v].generate(text, sid=0, speed=1.0)
    x = np.asarray(a.samples)
    n = int(len(x) * RATE / a.sample_rate)
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x)

def band(x, lo, hi):
    f = np.fft.rfft(x); k = np.fft.rfftfreq(len(x), 1 / RATE)
    f[(k < lo) | (k > hi)] = 0
    return np.fft.irfft(f, len(x))

def phone(x):
    """Banda telefonica e compressione mu-law a 8 bit."""
    x = band(x, 300, 3400); x = x / (np.abs(x).max() + 1e-9) * 0.8
    y = np.sign(x) * np.log1p(255 * np.abs(x)) / np.log(256)
    y = np.round(y * 127) / 127
    return np.sign(y) * (256 ** np.abs(y) - 1) / 255

def room(x, seconds, direct):
    """Eco della stanza: coda casuale che decade; `direct` = voce diretta rispetto all'eco, in dB."""
    n = int(seconds * RATE)
    h = rng.standard_normal(n) * np.exp(-6.9 * np.arange(n) / n)
    h[0] = 0; h *= np.sqrt(10 ** (-direct / 10) / (h ** 2).sum()); h[0] = 1
    m = len(x) + n
    return np.fft.irfft(np.fft.rfft(x, m) * np.fft.rfft(h, m), m)[:len(x)]

def noise(x, snr):
    n = band(rng.standard_normal(len(x)), 80, 4000)
    n *= np.sqrt((x ** 2).mean() / (n ** 2).mean() / 10 ** (snr / 10))
    return x + n

def mix(i, lines):
    parts = [np.zeros(RATE // 2)]
    for l in lines:
        caller = l["who"] == "caller"
        x = say(i % 2 if caller else 1 - i % 2, l["text"])
        if caller and condition != "pulito": x = phone(x)
        parts += [x / (np.abs(x).max() + 1e-9) * 0.6, np.zeros(int(0.7 * RATE))]
    x = np.concatenate(parts)
    if condition == "vivavoce": x = noise(room(x, 0.4, 8), 20)   # telefono a circa 30 cm, stanza tranquilla
    if condition == "difficile": x = noise(room(x, 0.6, 0), 10)   # telefono lontano, TV accesa in sottofondo
    return (x / np.abs(x).max() * 0.9).astype(np.float32)

calls = json.load(open(calls))
def recording(i, c):
    f = f"{models}/audio-{condition}-{c['id']}.npy"
    if not os.path.exists(f): np.save(f, mix(i, c["lines"]))
    return np.load(f)
if size == "audio":
    for i, c in enumerate(calls): recording(i, c)
    sys.exit()

if size == "parakeet":
    d = f"{models}/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
    asr = so.OfflineRecognizer.from_transducer(encoder=f"{d}/encoder.int8.onnx", decoder=f"{d}/decoder.int8.onnx",
        joiner=f"{d}/joiner.int8.onnx", tokens=f"{d}/tokens.txt", model_type="nemo_transducer", num_threads=2)
else:
    d = f"{models}/sherpa-onnx-whisper-{size}"
    asr = so.OfflineRecognizer.from_whisper(encoder=f"{d}/{size}-encoder.int8.onnx", decoder=f"{d}/{size}-decoder.int8.onnx",
        tokens=f"{d}/{size}-tokens.txt", language="it", task="transcribe", num_threads=1)
result, audio, spent = {}, 0, 0
for i, c in enumerate(calls):
    x = recording(i, c)
    vad = so.VoiceActivityDetector(so.VadModelConfig(silero_vad=so.SileroVadModelConfig(model=f"{models}/silero_vad.onnx",
        min_silence_duration=0.4, max_speech_duration=12), sample_rate=RATE), buffer_size_in_seconds=120)
    for k in range(0, len(x) - 512, 512): vad.accept_waveform(x[k:k + 512])
    vad.flush()
    texts = []
    while not vad.empty():
        s = asr.create_stream(); s.accept_waveform(RATE, vad.front.samples)
        t = time.time(); asr.decode_stream(s); spent += time.time() - t
        texts.append(s.result.text.strip()); vad.pop()
    audio += len(x) / RATE
    result[c["id"]] = texts
    json.dump(result, open(out, "w"), ensure_ascii=False, indent=0)
print(size, condition, f"audio {audio:.0f}s, calcolo {spent:.0f}s")
