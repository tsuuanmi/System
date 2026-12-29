/**
 * What the home screen of a phone shows: the manifest and the icons of the dashboard. The icons are drawn here, in the
 * colours of the page, so that the repository holds no binary file and a change of the mark is a change of a few lines.
 */
import { crc32, deflateSync } from 'node:zlib'

const CLAY = [0x9c, 0x45, 0x26]
const PAPER = [0xfa, 0xf9, 0xf5]
/** The mark, three lines of a list: the ends of each and its height, in parts of the side. */
const LINES = [
  [0.3, 0.7, 0.34],
  [0.3, 0.62, 0.5],
  [0.3, 0.52, 0.66],
] as const
const HALF = 0.045

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** A square PNG of `side` pixels, opaque: the phone rounds its corners itself. */
function png(side: number): Buffer {
  const pixels = Buffer.alloc(side * (1 + side * 3))
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      // How much of the pixel a line with round ends covers.
      const cover = Math.max(
        0,
        ...LINES.map(([from, to, at]) => {
          const away = Math.hypot(x + 0.5 - Math.min(Math.max(x + 0.5, from * side), to * side), y + 0.5 - at * side)
          return Math.min(1, HALF * side + 0.5 - away)
        }),
      )
      pixels.set(
        CLAY.map((value, i) => Math.round(value + (PAPER[i]! - value) * cover)),
        y * (1 + side * 3) + 1 + x * 3,
      )
    }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side)
  head.writeUInt32BE(side, 4)
  // 8 bits for each of red, green and blue.
  head.set([8, 2], 8)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}

const SIDES = { '/apple-touch-icon.png': 180, '/icon-512.png': 512 }
const MANIFEST = JSON.stringify({
  name: 'System',
  short_name: 'System',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#faf9f5',
  theme_color: '#faf9f5',
  icons: Object.entries(SIDES).map(([src, side]) => ({ src, sizes: `${side}x${side}`, type: 'image/png' })),
})

/** The files of the home screen, by their path: the type of each and its content, drawn when it is first asked for. */
export const HOME_SCREEN = new Map<string, () => [string, string | Buffer]>([
  ['/manifest.webmanifest', () => ['application/manifest+json', MANIFEST]],
  ...Object.entries(SIDES).map(([path, side]): [string, () => [string, Buffer]] => {
    let drawn: Buffer | undefined
    return [path, () => ['image/png', (drawn ??= png(side))]]
  }),
])
