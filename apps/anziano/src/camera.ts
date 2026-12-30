const stop = (stream: MediaStream) => stream.getTracks().forEach((t) => t.stop())
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms) })
  return Promise.race([p, limit]).finally(() => clearTimeout(timer))
}

/** Apre una camera e la spegne comunque, anche se l'apertura arriva dopo il tempo massimo. */
async function withCamera<T>(video: MediaTrackConstraints | true, work: (s: MediaStream) => Promise<T>): Promise<T> {
  let expired = false
  const opening = navigator.mediaDevices.getUserMedia({ video, audio: false }).then((s) => {
    if (expired) stop(s)
    return s
  })
  const stream = await withTimeout(opening, 15000).catch((e) => { expired = true; throw e })
  try {
    return await withTimeout(work(stream), 8000)
  } finally {
    stop(stream)
  }
}

/** Una sola foto, dalla camera indicata e solo da quella. Resta in memoria, mai su disco o in rete. */
export function takePhoto(mediaDeviceId: string): Promise<HTMLCanvasElement> {
  return withCamera({ deviceId: { exact: mediaDeviceId } }, async (stream) => {
    const used = stream.getVideoTracks()[0]?.getSettings().deviceId
    if (used !== mediaDeviceId) throw new Error('wrong_camera')
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()
    await wait(1200) // tempo per l'esposizione, e perché l'indicatore sia percepibile
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    if (!canvas.width) throw new Error('no_frame')
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    video.srcObject = null
    return canvas
  })
}

/** Copia ridotta per l'invio: 1280 px bastano per un volto e limitano i dati. */
export function toJpeg(photo: HTMLCanvasElement): Promise<Blob> {
  const scale = Math.min(1, 1280 / Math.max(photo.width, photo.height))
  const small = document.createElement('canvas')
  small.width = Math.round(photo.width * scale)
  small.height = Math.round(photo.height * scale)
  small.getContext('2d')!.drawImage(photo, 0, 0, small.width, small.height)
  return new Promise((ok, no) => small.toBlob((b) => {
    small.width = 0
    if (b) ok(b)
    else no(new Error('no_jpeg'))
  }, 'image/jpeg', 0.8))
}

/** Il browser rivela i nomi delle camere solo dopo averne accesa una per un istante. */
export function findCameras(): Promise<MediaDeviceInfo[]> {
  return withCamera(true, async () =>
    (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId))
}
